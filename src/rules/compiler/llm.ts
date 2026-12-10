import { config } from "../../config";
import { SYSTEM_PROMPT, userPrompt } from "./prompt";

let disabled = false;
let disabledReason = "";
let sendTemperature = !/^(o\d|gpt-5)/i.test(config.openaiModel);
let inflight = 0;
const waiters: (() => void)[] = [];

export function llmAvailable(): boolean {
  return !disabled && config.openaiKey.length > 0;
}

export function llmStatus(): string {
  if (!config.openaiKey) return "no api key";
  if (disabled) return `disabled: ${disabledReason}`;
  return `enabled (${config.openaiModel})`;
}

function acquire(waitMs: number): Promise<boolean> {
  if (inflight < config.llmMaxConcurrent) {
    inflight++;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const grant = () => {
      clearTimeout(timer);
      inflight++;
      resolve(true);
    };
    const timer = setTimeout(() => {
      const i = waiters.indexOf(grant);
      if (i >= 0) waiters.splice(i, 1);
      resolve(false);
    }, Math.max(0, waitMs));
    waiters.push(grant);
  });
}

function release(): void {
  inflight--;
  const next = waiters.shift();
  if (next) next();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function callLlm(text: string, timeoutMs: number, feedback?: string): Promise<unknown> {
  if (!llmAvailable()) throw new Error("llm unavailable");
  const deadline = Date.now() + Math.max(500, timeoutMs);
  if (!(await acquire(deadline - Date.now() - 400))) throw new Error("llm queue wait exceeded budget");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(300, deadline - Date.now()));
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const body: Record<string, unknown> = {
        model: config.openaiModel,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt(text, feedback) }
        ],
        response_format: { type: "json_object" }
      };
      if (sendTemperature) body.temperature = 0;
      const r = await fetch(`${config.openaiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.openaiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (r.status === 401 || r.status === 403 || r.status === 404) {
        disabled = true;
        disabledReason = `HTTP ${r.status}`;
        throw new Error(`llm disabled after HTTP ${r.status}`);
      }
      if (r.status === 400 && sendTemperature) {
        const errText = await r.text();
        if (/temperature/i.test(errText)) {
          sendTemperature = false;
          continue;
        }
        throw new Error(`llm HTTP 400: ${errText.slice(0, 200)}`);
      }
      if (r.status === 429 || r.status >= 500) {
        await r.text().catch(() => "");
        const wait = 250 * (attempt + 1);
        if (Date.now() + wait + 800 > deadline) throw new Error(`llm HTTP ${r.status}, no time to retry`);
        await sleep(wait);
        continue;
      }
      if (!r.ok) throw new Error(`llm HTTP ${r.status}`);
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      const content = j.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("llm returned no content");
      const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      return JSON.parse(cleaned);
    }
    throw new Error("llm retries exhausted");
  } finally {
    clearTimeout(timer);
    release();
  }
}
