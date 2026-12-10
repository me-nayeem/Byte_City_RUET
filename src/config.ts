import "./util/env";

function num(name: string, def: number): number {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export type DecisionPolicy = "most_severe" | "first" | "last";

export const config = {
  port: num("PORT", 3000),
  openaiKey: process.env.NIGHTWATCH_NO_LLM === "1" ? "" : (process.env.OPENAI_API_KEY || "").trim(),
  openaiModel: (process.env.OPENAI_MODEL || "gpt-4.1").trim(),
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").trim().replace(/\/+$/, ""),
  llmCallTimeoutMs: num("LLM_CALL_TIMEOUT_MS", 5500),
  compileBudgetMs: num("COMPILE_BUDGET_MS", 6500),
  llmVotes: num("LLM_VOTES", 2),
  decisionPolicy: (process.env.DECISION_POLICY || "most_severe") as DecisionPolicy,
  dedupeReasons: process.env.DEDUPE_REASONS !== "false",
  dropNoneWhenOthers: process.env.DROP_NONE_WHEN_OTHERS !== "false",
  sessionTtlMs: num("SESSION_TTL_MS", 45 * 60 * 1000),
  logCompile: process.env.LOG_COMPILE !== "false"
};
