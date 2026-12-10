import { readFileSync } from "fs";

interface Delivery {
  delivery_order?: number;
  delay_ms?: number;
  parallel_group?: string | number | null;
  event?: Record<string, unknown>;
  raw_body?: string;
  raw?: string;
  expected_http_status?: number;
  expected_status?: number;
  expected_body?: Record<string, unknown>;
  method?: string;
  path?: string;
  ungraded_ambiguous_fields?: string[];
}

interface SuiteTest {
  id: string;
  title?: string;
  primary_dimension?: string;
  delivery_plan: Delivery[];
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && !/^https?:/.test(a));
const base = (args.find((a) => /^https?:/.test(a)) || "http://localhost:3000").replace(/\/+$/, "");
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const verbose = args.includes("--verbose");
if (!file) {
  console.error("usage: tsx scripts/suite.ts <suite.json> [baseUrl] [--only=ID,ID] [--verbose]");
  process.exit(2);
}

function salvageTests(text: string): SuiteTest[] {
  const at = ['"tests"', '"test_cases"', '"cases"'].map((k) => text.indexOf(k)).filter((n) => n >= 0);
  const start = at.length ? Math.min(...at) : -1;
  if (start < 0) return [];
  let i = text.indexOf("[", start) + 1;
  const out: SuiteTest[] = [];
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i])) i++;
    if (text[i] !== "{") break;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let j = i;
    for (; j < text.length; j++) {
      const ch = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) break;
    try {
      out.push(JSON.parse(text.slice(i, j + 1)));
    } catch {
      break;
    }
    i = j + 1;
  }
  return out;
}

function loadTests(path: string): { tests: SuiteTest[]; truncated: boolean } {
  const text = readFileSync(path, "utf8");
  try {
    const j = JSON.parse(text);
    const list = Array.isArray(j) ? j : j.tests ?? j.test_cases ?? j.cases ?? [];
    return { tests: list, truncated: false };
  } catch {
    return { tests: salvageTests(text), truncated: true };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GRADED = ["decision", "reason_codes", "matched_rules", "actions", "balance_after"];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function bodyFor(d: Delivery, suffix: string): string {
  if (typeof d.raw_body === "string") return d.raw_body;
  if (typeof d.raw === "string") return d.raw;
  const ev = { ...(d.event || {}) };
  if (typeof ev.session_id === "string") ev.session_id = ev.session_id + suffix;
  return JSON.stringify(ev);
}

function diff(d: Delivery, status: number, body: Record<string, unknown>): string[] {
  const out: string[] = [];
  const wantStatus = d.expected_http_status ?? d.expected_status;
  const want = d.expected_body || {};
  const skip = new Set((d.ungraded_ambiguous_fields || []).map((f) => f.replace(/^(?:body|response|expected_body)\./, "")));
  if (wantStatus !== undefined && status !== wantStatus) out.push(`status ${status} != ${wantStatus}`);
  if ("error" in want) {
    if (body.error !== want.error) out.push(`error ${JSON.stringify(body.error)} != ${JSON.stringify(want.error)}`);
    return out;
  }
  for (const k of GRADED) {
    if (!(k in want) || skip.has(k)) continue;
    const got = body[k] === undefined ? null : body[k];
    if (!same(got, want[k])) out.push(`${k} ${JSON.stringify(got)} != ${JSON.stringify(want[k])}`);
  }
  const ef = (want.facts || {}) as Record<string, unknown>;
  const gf = (body.facts || {}) as Record<string, unknown>;
  for (const k of Object.keys(ef)) {
    if (skip.has("facts") || skip.has(`facts.${k}`) || skip.has(k)) continue;
    const got = gf[k] === undefined ? null : gf[k];
    if (!same(got, ef[k])) out.push(`facts.${k} ${JSON.stringify(got)} != ${JSON.stringify(ef[k])}`);
  }
  return out;
}

async function send(d: Delivery, suffix: string) {
  const t0 = Date.now();
  const method = (d.method || "POST").toUpperCase();
  const path = d.path || "/decide";
  const init: RequestInit = { method, headers: { "Content-Type": "application/json" } };
  if (method !== "GET" && method !== "HEAD") init.body = bodyFor(d, suffix);
  const r = await fetch(`${base}${path}`, init);
  const text = await r.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    body = { __raw: text };
  }
  return { d, status: r.status, body, ms: Date.now() - t0 };
}

async function runTest(t: SuiteTest): Promise<string[]> {
  const suffix = "-" + Math.random().toString(36).slice(2, 7);
  const plan = [...t.delivery_plan].sort((a, b) => (a.delivery_order ?? 0) - (b.delivery_order ?? 0));
  const groups: Delivery[][] = [];
  for (const d of plan) {
    const last = groups[groups.length - 1];
    const g = d.parallel_group;
    if (g !== null && g !== undefined && last && last[0].parallel_group === g) last.push(d);
    else groups.push([d]);
  }
  const problems: string[] = [];
  for (const g of groups) {
    const results = await Promise.all(
      g.map(async (d) => {
        if (d.delay_ms) await sleep(d.delay_ms);
        return send(d, suffix);
      })
    );
    for (const r of results) {
      const p = diff(r.d, r.status, r.body);
      const seq = (r.d.event as any)?.seq ?? "raw";
      if (r.ms > 8000) p.push(`took ${r.ms} ms (over 8 s)`);
      if (p.length) problems.push(`seq ${seq}: ${p.join("; ")}${verbose ? `\n        got ${JSON.stringify(r.body)}` : ""}`);
    }
  }
  return problems;
}

async function main() {
  const { tests, truncated } = loadTests(file as string);
  if (truncated) console.log(`note: ${file} is not valid JSON (truncated); recovered ${tests.length} complete tests`);
  const selected = only ? tests.filter((t) => only.includes(t.id)) : tests;
  const byDim = new Map<string, { pass: number; fail: number }>();
  let pass = 0;
  for (const t of selected) {
    const problems = await runTest(t).catch((e) => [`runner error: ${(e as Error).message}`]);
    const dim = t.primary_dimension || "?";
    const s = byDim.get(dim) ?? { pass: 0, fail: 0 };
    if (problems.length === 0) {
      pass++;
      s.pass++;
      console.log(`PASS ${t.id} ${t.title ?? ""}`);
    } else {
      s.fail++;
      console.log(`FAIL ${t.id} ${t.title ?? ""}\n   ${problems.join("\n   ")}`);
    }
    byDim.set(dim, s);
  }
  console.log("\nby dimension:");
  for (const [d, s] of byDim) console.log(`  ${d}: ${s.pass}/${s.pass + s.fail}`);
  console.log(`\n${pass}/${selected.length} tests passed`);
  process.exit(pass === selected.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
