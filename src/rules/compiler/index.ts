import { config } from "../../config";
import { DECISIONS, REASONS } from "../../domain/events";
import { canonicalJson, isPlainObject } from "../../util/path";
import { buildRuleset } from "../ruleset";
import { CompiledRuleset, CompiledText, Condition, Decision, Outcome, RawRuleset } from "../types";
import { parseConditionFallback } from "./fallbackParser";
import { simplifyCondition } from "./normalize";
import { callLlm, llmAvailable } from "./llm";
import { parseOutcome } from "./outcome";
import { normalizeText } from "./text";
import { sanitizeCondition, verifyCondition } from "./verify";
import { WARM_ENTRIES } from "./warm";

const cache = new Map<string, CompiledText>();
const inflight = new Map<string, Promise<CompiledText>>();

interface Candidate {
  when: Condition;
  outcome: Partial<Outcome>;
  problems: string[];
  key: string;
}

function cacheKey(text: string): string {
  return normalizeText(text);
}

export function warmCache(): void {
  for (const e of WARM_ENTRIES) seedCompiled(e.text, e.when, e.outcome, "warm");
}

export function seedCompiled(text: string, when: Condition, outcome: Outcome, source = "seed"): void {
  cache.set(cacheKey(text), { when, outcome, source });
}

function llmOutcome(x: Record<string, unknown>): Partial<Outcome> {
  const o: Partial<Outcome> = {};
  if (typeof x.decision === "string" && DECISIONS.includes(x.decision.toUpperCase())) o.decision = x.decision.toUpperCase() as Decision;
  if (typeof x.reason === "string" && REASONS.includes(x.reason.toUpperCase())) o.reason = x.reason.toUpperCase();
  if (typeof x.freeze === "boolean") o.freeze = x.freeze;
  if (typeof x.stop === "boolean") o.stop = x.stop;
  return o;
}

function toCandidate(text: string, raw: unknown): Candidate | null {
  if (!isPlainObject(raw)) return null;
  const parsed = sanitizeCondition(raw.when ?? raw.condition);
  if (!parsed) return null;
  const when = simplifyCondition(parsed);
  return { when, outcome: llmOutcome(raw), problems: verifyCondition(text, when), key: canonicalJson(when) };
}

function pickCandidate(cands: Candidate[], fallbackKey: string | null): Candidate | null {
  const valid = cands.filter((c) => c.problems.length === 0);
  const pool = valid.length ? valid : cands;
  if (!pool.length) return null;
  const votes = new Map<string, { c: Candidate; n: number }>();
  for (const c of pool) {
    const v = votes.get(c.key);
    if (v) v.n++;
    else votes.set(c.key, { c, n: 1 });
  }
  if (fallbackKey && votes.has(fallbackKey)) votes.get(fallbackKey)!.n += 0.5;
  let best: { c: Candidate; n: number } | null = null;
  for (const v of votes.values()) if (!best || v.n > best.n) best = v;
  return best ? best.c : null;
}

function mergeOutcome(text: string, llm: Partial<Outcome>[]): Outcome {
  const det = parseOutcome(text);
  const vote = <K extends keyof Outcome>(k: K): Outcome[K] | undefined => {
    const counts = new Map<string, { v: Outcome[K]; n: number }>();
    for (const o of llm) {
      const v = o[k];
      if (v === undefined) continue;
      const key = String(v);
      const c = counts.get(key);
      if (c) c.n++;
      else counts.set(key, { v: v as Outcome[K], n: 1 });
    }
    let best: { v: Outcome[K]; n: number } | undefined;
    for (const c of counts.values()) if (!best || c.n > best.n) best = c;
    return best?.v;
  };
  const decision = det.decision ?? vote("decision") ?? "HOLD";
  const reason = det.reason ?? vote("reason") ?? "NONE";
  const mentionsFreeze = /\bfreez/i.test(text);
  const freeze = decision === "DECLINE" && (det.freeze || (mentionsFreeze && (vote("freeze") ?? false)));
  const stop = det.stop ?? vote("stop") ?? false;
  return { decision, reason, freeze, stop };
}

async function compileFresh(text: string): Promise<CompiledText> {
  const started = Date.now();
  let fallback: Condition | null = null;
  try {
    fallback = parseConditionFallback(text);
  } catch (err) {
    console.error("[compile] fallback parser crashed:", err);
  }
  const fallbackKey = fallback ? canonicalJson(fallback) : null;
  if (!llmAvailable()) {
    return { when: fallback ?? { any: [] }, outcome: mergeOutcome(text, []), source: "fallback" };
  }
  const remaining = () => config.compileBudgetMs - (Date.now() - started);
  const run = (feedback?: string) =>
    callLlm(text, Math.min(config.llmCallTimeoutMs, remaining()), feedback)
      .then((raw) => toCandidate(text, raw))
      .catch((err) => {
        console.error("[compile] llm call failed:", (err as Error).message);
        return null;
      });
  const cands: Candidate[] = [];
  const settled = (): boolean => {
    const valid = cands.filter((c) => c.problems.length === 0);
    if (fallbackKey && valid.some((c) => c.key === fallbackKey)) return true;
    const counts = new Map<string, number>();
    for (const c of valid) counts.set(c.key, (counts.get(c.key) ?? 0) + 1);
    return [...counts.values()].some((n) => n >= 2);
  };
  await new Promise<void>((resolve) => {
    let pending = 0;
    let launched = 0;
    let finished = false;
    const timers: NodeJS.Timeout[] = [];
    const finish = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      resolve();
    };
    const launch = (): boolean => {
      if (finished || !llmAvailable() || remaining() < 800 || launched >= config.llmMaxCalls) return false;
      launched++;
      pending++;
      void run().then((c) => {
        pending--;
        if (c) cands.push(c);
        if (settled()) return finish();
        if (pending === 0 && !launch()) finish();
      });
      return true;
    };
    if (!launch()) finish();
    timers.push(setTimeout(() => (settled() ? finish() : launch()), 2200));
    timers.push(setTimeout(finish, Math.max(0, remaining())));
  });
  const agreed = settled();
  if (!agreed && !cands.some((c) => c.problems.length === 0) && remaining() > 1500 && llmAvailable()) {
    const feedback = cands.find((c) => c.problems.length)?.problems.join("\n");
    const extra = await run(feedback);
    if (extra) cands.push(extra);
  }
  const chosen = pickCandidate(cands, fallbackKey);
  const outcome = mergeOutcome(text, cands.map((c) => c.outcome));
  if (chosen && (chosen.problems.length === 0 || !fallback)) {
    return { when: chosen.when, outcome, source: cands.length ? "llm" : "fallback" };
  }
  if (fallback) {
    const fbProblems = verifyCondition(text, fallback);
    if (!chosen || fbProblems.length < chosen.problems.length) return { when: fallback, outcome, source: "fallback" };
  }
  return { when: chosen ? chosen.when : { any: [] }, outcome, source: chosen ? "llm-unverified" : "none" };
}

export function compileText(text: string): Promise<CompiledText> {
  const key = cacheKey(text);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(key);
  if (running) return running;
  const p = compileFresh(text)
    .then((res) => {
      if (res.source === "llm" || res.source === "warm") cache.set(key, res);
      if (config.logCompile) console.log(`[compile] ${res.source}: ${text.slice(0, 80)}... -> ${JSON.stringify(res)}`);
      return res;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export async function compileRuleset(raw: RawRuleset): Promise<CompiledRuleset> {
  const compiled = new Map<string, CompiledText>();
  await Promise.all(
    raw.rules
      .filter((r) => r.enabled === true)
      .map(async (r) => {
        try {
          compiled.set(r.id, await compileText(r.text));
        } catch (err) {
          console.error(`[compile] rule ${r.id} failed:`, err);
          compiled.set(r.id, { when: { any: [] }, outcome: mergeOutcome(r.text, []), source: "none" });
        }
      })
  );
  return buildRuleset(raw, compiled);
}
