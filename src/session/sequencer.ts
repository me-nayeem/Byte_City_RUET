import { Ev, MONEY_OUT } from "../domain/events";
import { processEvent } from "../engine/pipeline";
import { ackBody } from "../engine/response";
import { conflict } from "../http/errors";
import { startRulesCompile } from "../rules/compileSession";
import { canonicalJson } from "../util/path";
import { createSession, getSession } from "./store";
import { Pending, Session, StoredResponse } from "./types";

const RULES_WAIT_CAP_MS = 6800;

export function fingerprint(ev: Ev): string {
  const copy: Record<string, unknown> = { ...ev };
  delete copy.received_at;
  return canonicalJson(copy);
}

function clearTimer(s: Session): void {
  if (s.timer) {
    clearTimeout(s.timer);
    s.timer = null;
  }
}

function scheduleGapTimer(s: Session): void {
  if (s.buffer.size === 0) {
    clearTimer(s);
    return;
  }
  if (s.buffer.has(s.next) || s.timer) return;
  s.timer = setTimeout(() => {
    s.timer = null;
    if (s.buffer.size === 0 || s.buffer.has(s.next)) {
      void drain(s);
      return;
    }
    const lowest = Math.min(...s.buffer.keys());
    for (let q = s.next; q < lowest; q++) s.givenUp.add(q);
    if (lowest > s.next) s.next = lowest;
    void drain(s);
  }, s.gapMs);
}

function safeProcess(s: Session, ev: Ev): StoredResponse {
  try {
    return processEvent(s, ev);
  } catch (err) {
    console.error(`[process] session ${s.id} seq ${ev.seq} crashed:`, err);
    return { status: 200, body: ackBody() };
  }
}

async function drain(s: Session): Promise<void> {
  if (s.draining) return;
  s.draining = true;
  let progressed = false;
  try {
    while (s.buffer.has(s.next)) {
      const p = s.buffer.get(s.next) as Pending;
      if (MONEY_OUT.has(p.event.type) && s.rulesPending) {
        const pending = s.rulesPending;
        let timer: NodeJS.Timeout | undefined;
        const capped = new Promise<void>((r) => (timer = setTimeout(r, RULES_WAIT_CAP_MS)));
        await Promise.race([pending, capped]);
        if (timer) clearTimeout(timer);
        if (s.rulesPending === pending) s.rulesPending = null;
        continue;
      }
      const res = safeProcess(s, p.event);
      s.buffer.delete(s.next);
      s.done.set(s.next, { fp: p.fp, res });
      s.next++;
      progressed = true;
      p.resolve(res);
    }
  } finally {
    s.draining = false;
  }
  if (progressed) clearTimer(s);
  scheduleGapTimer(s);
}

function makePending(ev: Ev, fp: string): Pending {
  let resolve!: (r: StoredResponse) => void;
  const promise = new Promise<StoredResponse>((r) => (resolve = r));
  return { fp, event: ev, promise, resolve };
}

export async function submit(ev: Ev): Promise<StoredResponse> {
  const fp = fingerprint(ev);
  let s = getSession(ev.session_id);
  if (!s && ev.type === "SESSION_START") {
    s = createSession(ev);
    const res: StoredResponse = { status: 200, body: ackBody() };
    s.done.set(ev.seq, { fp, res });
    startRulesCompile(s, ev.config.rules, true);
    return res;
  }
  if (!s) throw new Error("session vanished");
  const stored = s.done.get(ev.seq);
  if (stored) {
    if (stored.fp !== fp) throw conflict("PAYLOAD_MISMATCH");
    return stored.res;
  }
  const buffered = s.buffer.get(ev.seq);
  if (buffered) {
    if (buffered.fp !== fp) throw conflict("PAYLOAD_MISMATCH");
    return buffered.promise;
  }
  if (ev.seq < s.next || s.givenUp.has(ev.seq)) throw conflict("STALE_SEQ");
  const p = makePending(ev, fp);
  s.buffer.set(ev.seq, p);
  void drain(s);
  scheduleGapTimer(s);
  return p.promise;
}
