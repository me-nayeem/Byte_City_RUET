import { config } from "../config";
import { isEchoFact } from "../facts/keywords";
import { collectFacts, evalCondition, FactLookup } from "./evaluator";
import { CompiledRule, CompiledRuleset, CompiledText, Decision, RawRuleset } from "./types";

export function codepointCompare(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const cx = x[i].codePointAt(0) as number;
    const cy = y[i].codePointAt(0) as number;
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

export function buildRuleset(raw: RawRuleset, compiled: Map<string, CompiledText>): CompiledRuleset {
  const rules: CompiledRule[] = [];
  for (const r of raw.rules) {
    if (r.enabled !== true) continue;
    const c = compiled.get(r.id);
    if (!c) continue;
    rules.push({
      id: r.id,
      priority: r.priority,
      when: c.when,
      then: { decision: c.outcome.decision, reason: c.outcome.reason, freeze: c.outcome.decision === "DECLINE" && c.outcome.freeze },
      stop: c.outcome.stop
    });
  }
  rules.sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : codepointCompare(a.id, b.id)));
  const names: string[] = [];
  for (const r of rules) collectFacts(r.when, names);
  return {
    version: raw.version,
    defaultDecision: raw.default.decision,
    defaultReason: raw.default.reason,
    rules,
    factNames: names.filter(isEchoFact)
  };
}

export function defaultOnlyRuleset(raw: RawRuleset): CompiledRuleset {
  return {
    version: raw.version,
    defaultDecision: raw.default.decision,
    defaultReason: raw.default.reason,
    rules: [],
    factNames: []
  };
}

const SEVERITY: Record<Decision, number> = { APPROVE: 0, HOLD: 1, DECLINE: 2 };

export interface RuleResult {
  decision: Decision;
  reasons: string[];
  matched: string[];
  freeze: boolean;
}

export function runRules(rs: CompiledRuleset, lookup: FactLookup): RuleResult {
  const matched: CompiledRule[] = [];
  for (const r of rs.rules) {
    if (evalCondition(r.when, lookup)) {
      matched.push(r);
      if (r.stop) break;
    }
  }
  if (matched.length === 0) {
    return { decision: rs.defaultDecision, reasons: [rs.defaultReason], matched: [], freeze: false };
  }
  let decision: Decision;
  if (config.decisionPolicy === "first") decision = matched[0].then.decision;
  else if (config.decisionPolicy === "last") decision = matched[matched.length - 1].then.decision;
  else decision = matched.reduce<Decision>((d, r) => (SEVERITY[r.then.decision] > SEVERITY[d] ? r.then.decision : d), "APPROVE");
  let reasons = matched.map((r) => r.then.reason);
  if (config.dedupeReasons) reasons = reasons.filter((x, i) => reasons.indexOf(x) === i);
  if (config.dropNoneWhenOthers && reasons.some((x) => x !== "NONE")) reasons = reasons.filter((x) => x !== "NONE");
  if (reasons.length === 0) reasons = ["NONE"];
  const freeze = matched.some((r) => r.then.decision === "DECLINE" && r.then.freeze);
  return { decision, reasons, matched: matched.map((r) => r.id), freeze };
}
