import { readFileSync } from "fs";

interface Delivery {
  event: Record<string, unknown>;
  wave?: string;
  block?: number;
  status: number;
  body: Record<string, unknown>;
  delay_before_ms?: number;
  raw?: string;
}

const file = process.argv[2];
const base = (process.argv[3] || "http://localhost:3000").replace(/\/+$/, "");
const keep = process.argv.includes("--keep-session");
if (!file) {
  console.error("usage: tsx scripts/replay.ts <night.json> [baseUrl] [--keep-session]");
  process.exit(2);
}

interface Night {
  night?: string;
  deliveries: Delivery[];
}

let parsed: unknown = null;
try {
  parsed = JSON.parse(readFileSync(file, "utf8"));
} catch {
  parsed = null;
}
const isNightObj = (x: unknown): x is Night =>
  typeof x === "object" && x !== null && Array.isArray((x as Night).deliveries);
const nights: Night[] = Array.isArray(parsed) && parsed.length > 0 && parsed.every(isNightObj)
  ? parsed
  : isNightObj(parsed)
    ? [parsed]
    : [];
const isNight = nights.length > 0;
if (!isNight) require("./suite");
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);
const parallel = process.argv.includes("--parallel");
const repeat = Math.max(1, Number((process.argv.find((a) => a.startsWith("--repeat=")) || "--repeat=1").slice(9)) || 1);
const showPass = !process.argv.includes("--quiet");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function rewrite(d: Delivery, suffix: string): string {
  if (d.raw !== undefined) return d.raw;
  const ev = { ...d.event };
  if (typeof ev.session_id === "string") ev.session_id = ev.session_id + suffix;
  return JSON.stringify(ev);
}

const GRADED = ["decision", "reason_codes", "matched_rules", "actions", "balance_after"];

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diff(d: Delivery, status: number, body: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (status !== d.status) out.push(`status ${status} != ${d.status}`);
  if ("error" in d.body) {
    if (body.error !== d.body.error) out.push(`error ${JSON.stringify(body.error)} != ${JSON.stringify(d.body.error)}`);
    return out;
  }
  for (const k of GRADED) {
    if (!(k in d.body)) continue;
    const exp = d.body[k];
    const got = body[k] === undefined ? null : body[k];
    if (!same(got, exp)) out.push(`${k} ${JSON.stringify(got)} != ${JSON.stringify(exp)}`);
  }
  const ef = (d.body.facts || {}) as Record<string, unknown>;
  const gf = (body.facts || {}) as Record<string, unknown>;
  for (const k of Object.keys(ef)) {
    const got = gf[k] === undefined ? null : gf[k];
    if (!same(got, ef[k])) out.push(`facts.${k} ${JSON.stringify(got)} != ${JSON.stringify(ef[k])}`);
  }
  return out;
}

async function send(d: Delivery, suffix: string): Promise<{ d: Delivery; status: number; body: Record<string, unknown>; ms: number }> {
  const t0 = Date.now();
  const r = await fetch(`${base}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rewrite(d, suffix)
  });
  const text = await r.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { __raw: text };
  }
  return { d, status: r.status, body, ms: Date.now() - t0 };
}

interface NightResult {
  name: string;
  pass: number;
  fail: number;
  slowest: number;
  log: string[];
}

async function runNight(night: Night, name: string): Promise<NightResult> {
  const suffix = keep ? "" : "-" + Math.random().toString(36).slice(2, 8);
  const groups: Delivery[][] = [];
  for (const d of night.deliveries) {
    const last = groups[groups.length - 1];
    const concurrent = d.wave && d.wave !== "seq";
    if (concurrent && last && last[0].wave === d.wave && last[0].block === d.block) last.push(d);
    else groups.push([d]);
  }
  const res: NightResult = { name, pass: 0, fail: 0, slowest: 0, log: [] };
  for (const g of groups) {
    if (g[0].delay_before_ms) await sleep(g[0].delay_before_ms);
    const results = await Promise.all(
      g.map(async (d, i) => {
        if (i > 0) await sleep(i * 8);
        return send(d, suffix);
      })
    );
    for (const r of results) {
      const problems = diff(r.d, r.status, r.body);
      const seq = r.d.event?.seq ?? "?";
      const label = `${name} seq ${seq} ${r.d.event?.type ?? "raw"} (${r.ms} ms)`;
      res.slowest = Math.max(res.slowest, r.ms);
      if (problems.length === 0) {
        res.pass++;
        if (showPass) res.log.push(`PASS ${label}`);
      } else {
        res.fail++;
        res.log.push(`FAIL ${label}\n   ${problems.join("\n   ")}\n   got ${JSON.stringify(r.body)}`);
      }
      if (r.ms > 8000) res.log.push(`   SLOW: ${r.ms} ms exceeds 8 s`);
    }
  }
  res.log.push(`== ${name}: ${res.pass} passed, ${res.fail} failed (slowest ${res.slowest} ms)\n`);
  return res;
}

async function main() {
  const jobs: { night: Night; name: string }[] = [];
  for (let k = 0; k < repeat; k++) {
    for (const n of nights) {
      if (only && n.night !== only) continue;
      const base = n.night ?? "night";
      jobs.push({ night: n, name: repeat > 1 ? `${base}#${k + 1}` : base });
    }
  }
  const t0 = Date.now();
  const results: NightResult[] = [];
  if (parallel) {
    const all = await Promise.all(jobs.map((j) => runNight(j.night, j.name)));
    for (const r of all) {
      console.log(r.log.join("\n"));
      results.push(r);
    }
  } else {
    for (const j of jobs) {
      const r = await runNight(j.night, j.name);
      console.log(r.log.join("\n"));
      results.push(r);
    }
  }
  let pass = 0;
  let fail = 0;
  for (const r of results) {
    pass += r.pass;
    fail += r.fail;
    console.log(`${r.fail ? "FAIL" : "PASS"} ${r.name} ${r.pass}/${r.pass + r.fail}`);
  }
  console.log(`\n${pass} passed, ${fail} failed, ${results.length} nights ${parallel ? "in parallel" : "one by one"}, ${Date.now() - t0} ms`);
  process.exit(fail ? 1 : 0);
}

if (isNight) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
