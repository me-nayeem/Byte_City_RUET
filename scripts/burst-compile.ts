import { readFileSync } from "fs";
import { compileRuleset } from "../src/rules/compiler";
import { llmStatus } from "../src/rules/compiler/llm";
import { simplifyCondition } from "../src/rules/compiler/normalize";
import { Condition } from "../src/rules/types";
import { canonicalJson } from "../src/util/path";

const canon = (x: unknown) => canonicalJson(simplifyCondition(x as Condition)).replace(/"undefined\.[a-z0-9_]+"/g, '"undefined.x"');

async function main() {
  const files = process.argv.slice(2).length ? process.argv.slice(2) : ["test/compiler/corpus.json", "test/compiler/corpus2.json"];
  const cases = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as { text: string; when: unknown; outcome: unknown }[]);
  console.log(`LLM: ${llmStatus()}, ${cases.length} rules compiled as one ruleset`);
  const raw = {
    version: "burst",
    default: { decision: "APPROVE" as const, reason: "NONE" },
    rules: cases.map((c, i) => ({ id: `R-${String(i).padStart(2, "0")}`, priority: i, enabled: true, text: c.text }))
  };
  const t0 = Date.now();
  const rs = await compileRuleset(raw);
  const ms = Date.now() - t0;
  let ok = 0;
  rs.rules.forEach((r, i) => {
    const c = cases[i];
    const good = canon(r.when) === canon(c.when) && canonicalJson({ ...r.then, stop: r.stop }) === canonicalJson(c.outcome);
    if (good) ok++;
    else console.log(`BAD ${r.id}: ${c.text.slice(0, 90)}\n  got  ${canon(r.when)} ${JSON.stringify(r.then)} stop=${r.stop}\n  want ${canon(c.when)} ${JSON.stringify(c.outcome)}`);
  });
  console.log(`${ok}/${cases.length} correct in ${ms} ms`);
}

main();
