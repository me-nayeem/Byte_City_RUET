import "./env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { evalCondition } from "../src/rules/evaluator";
import { buildRuleset, runRules } from "../src/rules/ruleset";
import { Condition } from "../src/rules/types";

const facts: Record<string, unknown> = {
  "counterparty.is_new": true,
  "event.amount": 15000,
  "event.memo": "Invest BONUS now",
  "event.rail": "NPSB",
  "event.bn": "পুরস্কার জিতেছেন",
  "big.n": 9007199254740000,
  "event.empty": ""
};
const look = (n: string) => facts[n];
const leaf = (fact: string, op: string, value: unknown) => evalCondition({ fact, op, value } as Condition, look);

test("missing facts are false for every operator except is_missing", () => {
  for (const op of ["eq", "neq", "gt", "gte", "lt", "lte", "in", "not_in", "contains_any"]) {
    assert.equal(leaf("f.nothing", op, op.includes("in") || op === "contains_any" ? [] : 1), false, op);
  }
  assert.equal(leaf("f.nothing", "is_missing", null), true);
  assert.equal(leaf("event.amount", "is_missing", null), false);
  assert.equal(evalCondition({ not: { fact: "f.nothing", op: "neq", value: 1 } }, look), true);
});

test("strict types", () => {
  assert.equal(leaf("counterparty.is_new", "eq", 1), false);
  assert.equal(leaf("counterparty.is_new", "eq", true), true);
  assert.equal(leaf("counterparty.is_new", "neq", 1), false);
  assert.equal(leaf("event.amount", "eq", "15000"), false);
  assert.equal(leaf("event.amount", "neq", "7000"), false);
  assert.equal(leaf("event.amount", "neq", 7000), true);
  assert.equal(leaf("event.amount", "in", ["15000", 15000]), true);
  assert.equal(leaf("event.amount", "in", ["15000"]), false);
  assert.equal(leaf("event.amount", "not_in", ["15000"]), true);
  assert.equal(leaf("counterparty.is_new", "gt", 0), false);
  assert.equal(leaf("big.n", "gt", 9007199254739999), true);
});

test("empty lists and groups", () => {
  assert.equal(leaf("event.rail", "in", []), false);
  assert.equal(leaf("event.rail", "not_in", []), true);
  assert.equal(evalCondition({ all: [] }, look), true);
  assert.equal(evalCondition({ any: [] }, look), false);
  assert.equal(leaf("event.memo", "contains_any", []), false);
});

test("contains_any", () => {
  assert.equal(leaf("event.memo", "contains_any", ["bonus"]), true);
  assert.equal(leaf("event.memo", "contains_any", ["LOTTERY"]), false);
  assert.equal(leaf("event.bn", "contains_any", ["পুরস্কার"]), true);
  assert.equal(leaf("event.memo", "contains_any", [""]), true);
  assert.equal(leaf("event.empty", "contains_any", [""]), true);
  assert.equal(leaf("event.amount", "contains_any", ["1"]), false);
});

test("ordering, stop, disabled, combination", () => {
  const raw = {
    version: "v",
    default: { decision: "APPROVE" as const, reason: "NONE" },
    rules: [
      { id: "b", priority: 1, enabled: true, text: "x" },
      { id: "B", priority: 1, enabled: true, text: "y" },
      { id: "a", priority: 2, enabled: true, text: "z" },
      { id: "off", priority: 0, enabled: false, text: "w" }
    ]
  };
  const always: Condition = { all: [] };
  const compiled = new Map([
    ["b", { when: always, outcome: { decision: "HOLD" as const, reason: "MULE_ACTIVITY", freeze: false, stop: false }, source: "t" }],
    ["B", { when: { fact: "f.out_count_10m", op: "gte" as const, value: 1 }, outcome: { decision: "APPROVE" as const, reason: "NONE", freeze: false, stop: false }, source: "t" }],
    ["a", { when: always, outcome: { decision: "DECLINE" as const, reason: "ACCOUNT_TAKEOVER", freeze: true, stop: true }, source: "t" }],
    ["off", { when: always, outcome: { decision: "DECLINE" as const, reason: "CARD_TESTING", freeze: true, stop: true }, source: "t" }]
  ]);
  const rs = buildRuleset(raw, compiled);
  assert.deepEqual(rs.rules.map((r) => r.id), ["B", "b", "a"]);
  assert.deepEqual(rs.factNames, ["f.out_count_10m"]);
  const res = runRules(rs, () => undefined);
  assert.deepEqual(res, { decision: "DECLINE", reasons: ["MULE_ACTIVITY", "ACCOUNT_TAKEOVER"], matched: ["b", "a"], freeze: true });
  const none = runRules(buildRuleset({ ...raw, rules: [] }, new Map()), () => undefined);
  assert.deepEqual(none, { decision: "APPROVE", reasons: ["NONE"], matched: [], freeze: false });
});
