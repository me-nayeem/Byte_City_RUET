export type Op =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in"
  | "not_in"
  | "contains_any"
  | "is_missing";

export const OPS: ReadonlySet<string> = new Set([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "not_in",
  "contains_any",
  "is_missing"
]);

export type Leaf = { fact: string; op: Op; value: unknown };
export type Condition = Leaf | { all: Condition[] } | { any: Condition[] } | { not: Condition };

export type Decision = "APPROVE" | "HOLD" | "DECLINE";

export interface Outcome {
  decision: Decision;
  reason: string;
  freeze: boolean;
  stop: boolean;
}

export interface CompiledText {
  when: Condition;
  outcome: Outcome;
  source: string;
}

export interface CompiledRule {
  id: string;
  priority: number;
  when: Condition;
  then: { decision: Decision; reason: string; freeze: boolean };
  stop: boolean;
}

export interface CompiledRuleset {
  version: string;
  defaultDecision: Decision;
  defaultReason: string;
  rules: CompiledRule[];
  factNames: string[];
}

export interface RawRule {
  id: string;
  priority: number;
  enabled: boolean;
  text: string;
}

export interface RawRuleset {
  version: string;
  default: { decision: Decision; reason: string };
  rules: RawRule[];
}
