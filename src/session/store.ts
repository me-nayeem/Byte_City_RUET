import { config } from "../config";
import { Ev } from "../domain/events";
import { defaultOnlyRuleset } from "../rules/ruleset";
import { Session } from "./types";

const sessions = new Map<string, Session>();

export function getSession(id: string): Session | undefined {
  const s = sessions.get(id);
  if (s) s.touchedAt = Date.now();
  return s;
}

export function createSession(ev: Ev): Session {
  const cfg = ev.config;
  const s: Session = {
    id: ev.session_id,
    next: ev.seq + 1,
    buffer: new Map(),
    done: new Map(),
    givenUp: new Set(),
    timer: null,
    gapMs: cfg.gap_timeout_ms,
    draining: false,
    holdCapacity: cfg.hold_capacity_per_hour,
    balances: new Map(),
    accountCustomer: new Map(),
    frozen: new Set(),
    holds: new Map(),
    holdsPerHour: new Map(),
    confirmedFraud: new Set(),
    history: [],
    bySeq: new Map(),
    ruleset: defaultOnlyRuleset(cfg.rules),
    rulesPending: null,
    rulesToken: 0,
    touchedAt: Date.now(),
    endedAt: null
  };
  for (const a of cfg.accounts) {
    s.balances.set(a.account_id, a.balance);
    s.accountCustomer.set(a.account_id, a.customer_id);
  }
  sessions.set(s.id, s);
  return s;
}

export function sessionCount(): number {
  return sessions.size;
}

setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) {
    const idle = now - s.touchedAt;
    if (idle > config.sessionTtlMs && s.buffer.size === 0 && !s.draining) {
      if (s.timer) clearTimeout(s.timer);
      sessions.delete(id);
    }
  }
}, 60000).unref();
