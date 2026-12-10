export interface DecisionBody {
  decision: string;
  reason_codes: string[];
  matched_rules: string[];
  actions: { type: "FREEZE"; account_id: string }[];
  balance_after?: number;
  facts?: Record<string, unknown>;
  explanation?: string;
}

export function ackBody(): DecisionBody {
  return { decision: "ACK", reason_codes: ["NONE"], matched_rules: [], actions: [] };
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  return String(v);
}

export function explain(
  decision: string,
  reasons: string[],
  matched: string[],
  facts: Record<string, unknown> | undefined,
  note?: string
): string {
  const by = matched.length ? `by ${matched.join(", ")}` : note ?? "by default rule";
  const parts = facts ? Object.entries(facts).map(([k, v]) => `${k}=${fmt(v)}`) : [];
  const factText = parts.length ? `; facts: ${parts.join(", ")}` : "";
  return `${decision} ${by} (${reasons.join(", ")})${factText}.`;
}
