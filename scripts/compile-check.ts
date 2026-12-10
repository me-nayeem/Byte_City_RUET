import { readFileSync } from "fs";
import { compileText } from "../src/rules/compiler";
import { parseConditionFallback } from "../src/rules/compiler/fallbackParser";
import { llmStatus } from "../src/rules/compiler/llm";
import { parseOutcome } from "../src/rules/compiler/outcome";
import { simplifyCondition } from "../src/rules/compiler/normalize";
import { Condition } from "../src/rules/types";
import { canonicalJson } from "../src/util/path";

interface Case {
  text: string;
  when: unknown;
  outcome: Record<string, unknown>;
  note?: string;
}

function canon(x: unknown): string {
  return canonicalJson(simplifyCondition(x as Condition)).replace(/"undefined\.[a-z0-9_]+"/g, '"undefined.x"');
}

async function main() {
  const file = process.argv[2] || "test/compiler/corpus.json";
  const cases = JSON.parse(readFileSync(file, "utf8")) as Case[];
  console.log(`LLM: ${llmStatus()}`);
  let llmOk = 0;
  let fbOk = 0;
  let outOk = 0;
  for (const c of cases) {
    const want = canon(c.when);
    const fb = canon(parseConditionFallback(c.text));
    const out = parseOutcome(c.text);
    const t0 = Date.now();
    const res = await compileText(c.text);
    const ms = Date.now() - t0;
    const got = canon(res.when);
    const outGood = canonicalJson(res.outcome) === canonicalJson(c.outcome);
    if (got === want) llmOk++;
    if (fb === want) fbOk++;
    if (outGood) outOk++;
    const tag = `${got === want ? "OK " : "BAD"} final(${res.source}, ${ms}ms) | ${fb === want ? "OK " : "BAD"} fallback | ${outGood ? "OK " : "BAD"} outcome`;
    console.log(`${tag}${c.note ? "  [" + c.note + "]" : ""}\n  ${c.text.slice(0, 110)}`);
    if (got !== want) console.log(`  final:    ${got}\n  expected: ${want}`);
    if (fb !== want) console.log(`  fallback: ${fb}`);
    if (!outGood) console.log(`  outcome: ${JSON.stringify(res.outcome)} det=${JSON.stringify(out)}`);
  }
  console.log(`\nfinal ${llmOk}/${cases.length}, fallback ${fbOk}/${cases.length}, outcome ${outOk}/${cases.length}`);
}

main();
