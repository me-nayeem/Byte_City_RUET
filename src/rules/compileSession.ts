import { Session } from "../session/types";
import { compileRuleset } from "./compiler";
import { defaultOnlyRuleset } from "./ruleset";
import { RawRuleset } from "./types";

export function startRulesCompile(s: Session, raw: RawRuleset, isStart: boolean): void {
  const token = ++s.rulesToken;
  if (isStart) s.ruleset = defaultOnlyRuleset(raw);
  const p: Promise<void> = compileRuleset(raw)
    .then((rs) => {
      if (token === s.rulesToken) s.ruleset = rs;
    })
    .catch((err) => {
      console.error(`[compile] session ${s.id} ruleset ${raw.version} failed:`, err);
    })
    .finally(() => {
      if (s.rulesPending === p) s.rulesPending = null;
    });
  s.rulesPending = p;
}
