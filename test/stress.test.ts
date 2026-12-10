import "./env";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { seedCompiled } from "../src/rules/compiler";
import { evalCondition } from "../src/rules/evaluator";
import { Condition, Decision, Outcome } from "../src/rules/types";
import { CUSTOMER, ev, post, sleep, startServer, stopServer, ts } from "./helpers";

before(startServer);
after(stopServer);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type RuleSpec = { id: string; priority: number; enabled?: boolean; when: Condition; outcome: Outcome };

function seedRules(prefix: string, specs: RuleSpec[]) {
  return specs.map((r) => {
    const text = `${prefix} :: ${r.id}`;
    seedCompiled(text, r.when, r.outcome);
    return { id: r.id, priority: r.priority, enabled: r.enabled ?? true, text };
  });
}

const O = (decision: Decision, reason: string, stop = false, freeze = false): Outcome => ({ decision, reason, stop, freeze });
const L = (fact: string, op: string, value: unknown = null) => ({ fact, op, value }) as Condition;

function customerOf(i: number) {
  return { ...CUSTOMER, id: `C-${i}` };
}

function startWith(session: string, rules: unknown[], accounts: number, extra: Record<string, unknown> = {}) {
  return ev(session, 1, "SESSION_START", ts("22:00"), {
    config: {
      night_start: ts("22:00"),
      night_end: ts("04:00", "2026-12-11"),
      hold_capacity_per_hour: 3,
      gap_timeout_ms: 1500,
      accounts: Array.from({ length: accounts }, (_, i) => ({ account_id: `A-${i + 1}`, customer_id: `C-${i + 1}`, balance: 200000 })),
      rules: { version: "S-1", default: { decision: "APPROVE", reason: "NONE" }, rules },
      ...extra
    }
  });
}

test("16-rule ruleset: ordering, ties, disabled, stop, every operator, echo set", async () => {
  const S = "S-MANY";
  const rules = seedRules("MANY", [
    { id: "R-00", priority: 1, when: L("event.amount", "gt", 15000), outcome: O("DECLINE", "CARD_TESTING", true, true) },
    { id: "R-01", priority: 1, when: L("counterparty.is_new", "eq", true), outcome: O("HOLD", "MULE_ACTIVITY") },
    { id: "R-02", priority: 2, when: L("event.amount", "gte", 15000), outcome: O("APPROVE", "NONE") },
    { id: "R-03", priority: 3, when: { not: L("event.memo", "contains_any", ["lottery"]) }, outcome: O("HOLD", "SOCIAL_ENGINEERING_SCAM") },
    { id: "R-03b", priority: 3, enabled: false, when: { all: [] }, outcome: O("DECLINE", "CARD_TESTING", true, true) },
    { id: "R-04", priority: 4, when: L("f.failed_logins_15m", "gte", 0), outcome: O("DECLINE", "ACCOUNT_TAKEOVER", true) },
    { id: "R-05", priority: 4, when: { not: L("f.failed_logins_15m", "gte", 0) }, outcome: O("HOLD", "ACCOUNT_TAKEOVER") },
    { id: "R-06", priority: 5, when: L("event.counterparty.first_seen", "is_missing"), outcome: O("APPROVE", "NONE") },
    { id: "R-07", priority: 5, when: { all: [L("event.rail", "neq", "RTGS"), L("event.rail", "neq", 5)] }, outcome: O("DECLINE", "MULE_ACTIVITY", true) },
    { id: "R-08", priority: 6, when: L("event.customer.age_band", "in", ["26-35", "60+"]), outcome: O("HOLD", "DORMANT_REACTIVATION") },
    { id: "R-09", priority: 6, when: L("event.customer.segment", "not_in", []), outcome: O("HOLD", "CARD_TESTING") },
    { id: "R-10", priority: 7, when: L("event.amount", "lt", 0), outcome: O("DECLINE", "MULE_ACTIVITY", true, true) },
    {
      id: "R-11",
      priority: 8,
      when: { all: [{ any: [{ not: { all: [{ any: [L("txn.hour", "eq", 23)] }] } }] }] },
      outcome: O("DECLINE", "MULE_ACTIVITY", true)
    },
    {
      id: "R-12",
      priority: 9,
      when: { all: [L("txn.geo_is_home", "eq", false), L("account.balance", "gte", 15000)] },
      outcome: O("DECLINE", "ACCOUNT_TAKEOVER", true, true)
    },
    { id: "R-13", priority: 10, when: L("f.out_sum_60m", "gte", 0), outcome: O("APPROVE", "NONE") },
    { id: "R-14", priority: 11, enabled: false, when: L("f.tr_max_60m", "gte", 0), outcome: O("APPROVE", "NONE") }
  ]);
  assert.equal((await post(startWith(S, rules, 2))).status, 200);
  await post(ev(S, 2, "LOGIN", ts("22:30"), { customer: customerOf(1), device_id: "D-1", geo: "Dhaka", success: false }));
  await post(ev(S, 3, "SIM_SWAP", ts("22:50"), { customer: customerOf(1) }));
  const tr = (seq: number, at: string, account: string, cust: number, amount: number) =>
    ev(S, seq, "TRANSFER", at, {
      customer: customerOf(cust),
      account_id: account,
      amount,
      rail: "NPSB",
      device_id: "D-1",
      geo: "Dhaka",
      counterparty: { account_id: "X-NEW", bank: "B", name: "N", first_seen: null },
      memo: "Invest BONUS"
    });
  const r = await post(tr(4, ts("23:00"), "A-1", 1, 15000));
  assert.deepEqual(r.body.matched_rules, ["R-01", "R-02", "R-03", "R-05", "R-06", "R-08", "R-09", "R-12"]);
  assert.equal(r.body.decision, "DECLINE");
  assert.deepEqual(r.body.reason_codes, ["MULE_ACTIVITY", "SOCIAL_ENGINEERING_SCAM", "ACCOUNT_TAKEOVER", "DORMANT_REACTIVATION", "CARD_TESTING"]);
  assert.deepEqual(r.body.actions, [{ type: "FREEZE", account_id: "A-1" }]);
  assert.equal(r.body.balance_after, 200000);
  assert.deepEqual(r.body.facts, {
    "counterparty.is_new": true,
    "txn.hour": 23,
    "txn.geo_is_home": false,
    "account.balance": 200000,
    "f.out_sum_60m": 0
  });
  const frozen = await post(tr(5, ts("23:01"), "A-1", 1, 5));
  assert.deepEqual(frozen.body.reason_codes, ["ACCOUNT_FROZEN"]);
  const big: RuleSpec[] = Array.from({ length: 40 }, (_, i) => ({
    id: `N-${String(i).padStart(2, "0")}`,
    priority: 100 - i,
    when: L("event.amount", "gte", 1000000 + i),
    outcome: O("DECLINE", "MULE_ACTIVITY", true, true)
  }));
  big.push({ id: "N-HOLD", priority: 1000, when: L("f.out_count_10m", "gte", 0), outcome: O("HOLD", "MULE_ACTIVITY") });
  const upd = ev(S, 6, "RULES_UPDATE", ts("23:02"), { rules: { version: "S-2", default: { decision: "APPROVE", reason: "NONE" }, rules: seedRules("MANY2", big) } });
  assert.equal((await post(upd)).body.decision, "ACK");
  const r2 = await post(tr(7, ts("23:03"), "A-2", 2, 100));
  assert.equal(r2.body.decision, "HOLD");
  assert.deepEqual(r2.body.matched_rules, ["N-HOLD"]);
  assert.deepEqual(r2.body.facts, { "f.out_count_10m": 0 });
  assert.equal(r2.body.balance_after, 199900);
});


function randomRule(R: () => number, id: string, priority: number): RuleSpec {
  const pick = <T>(xs: T[]) => xs[Math.floor(R() * xs.length)];
  const leaf = (): Condition =>
    pick<() => Condition>([
      () => L("event.amount", pick(["gte", "lt", "gt", "lte"]), pick([500, 5000, 20000, 60000])),
      () => L("f.out_count_10m", "gte", pick([1, 2, 3])),
      () => L("f.out_sum_30m_inc", "gte", pick([10000, 50000, 120000])),
      () => L("f.out_sum_60m", "gt", pick([20000, 80000])),
      () => L("counterparty.is_new", "eq", pick([true, false, 1])),
      () => L("counterparty.confirmed_fraud", "eq", true),
      () => L("f.failed_logins_30m", "gte", pick([1, 2])),
      () => L("f.failed_logins_15m", "gte", 1),
      () => L("f.mins_since_sim_swap", "lte", pick([30, 60, 120])),
      () => L("txn.hour", "in", pick([[22, 23], [0, 1, 2], []])),
      () => L("f.senders_15m", "gte", pick([2, 3])),
      () => L("f.payers_60m", "gte", 2),
      () => L("f.card_30m", "gte", pick([1, 3])),
      () => L("f.small_card_10m", "gte", 2),
      () => L("f.card_max_120m", "lte", pick([100, 1000])),
      () => L("f.agents_90m", "gte", 2),
      () => L("f.cash_count_60m", "gte", 2),
      () => L("f.last_memo", "contains_any", ["gift", "crypto"]),
      () => L("f.last_out_memo", "is_missing"),
      () => L("account.balance", "lt", pick([50000, 100000])),
      () => L("txn.amount_pct_of_monthly_avg", "gte", pick([50, 150])),
      () => L("event.rail", pick(["eq", "neq"]), pick(["NPSB", "INTERNAL", "RTGS"])),
      () => L("event.memo", "contains_any", ["gift", "", "Crypto"]),
      () => L("f.mins_since_out", "lte", pick([2, 5])),
      () => L("f.tr_max_60m", "gte", 30000),
      () => L("f.dev_big_60m", "gte", 1),
      () => L("f.dev_people_60m", "gte", 2),
      () => L("counterparty.mins_since_beneficiary_add", "lte", 30),
      () => L("txn.geo_is_home", "eq", false)
    ])();
  const group = (depth: number): Condition => {
    const r = R();
    if (depth >= 3 || r < 0.45) return leaf();
    const kids = Array.from({ length: 1 + Math.floor(R() * 3) }, () => group(depth + 1));
    if (r < 0.7) return { all: kids };
    if (r < 0.92) return { any: kids };
    return { not: kids[0] };
  };
  const decision = pick<Decision>(["APPROVE", "HOLD", "HOLD", "DECLINE"]);
  const reason = pick(["ACCOUNT_TAKEOVER", "MULE_ACTIVITY", "SOCIAL_ENGINEERING_SCAM", "CARD_TESTING", "DORMANT_REACTIVATION", "NONE"]);
  return {
    id,
    priority,
    enabled: R() > 0.1,
    when: group(0),
    outcome: O(decision, reason, R() < 0.2, decision === "DECLINE" && R() < 0.4)
  };
}

function randomNight(seed: number, session: string, ruleCount: number, events: number) {
  const R = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(R() * xs.length)];
  const mkRules = (tag: string) =>
    seedRules(
      `RAND-${seed}-${tag}`,
      Array.from({ length: ruleCount }, (_, i) => randomRule(R, `R-${tag}-${String(i).padStart(3, "0")}`, Math.floor(R() * 10)))
    );
  const out: Record<string, unknown>[] = [startWith(session, mkRules("a"), 4, { hold_capacity_per_hour: 3 })];
  let minute = 0;
  const payees = ["X-1", "X-2", "X-3", "A-3"];
  for (let seq = 2; seq <= events; seq++) {
    minute += 1 + Math.floor(R() * 3);
    const d = new Date(Date.UTC(2026, 11, 10, 16, 0, 0) + minute * 60000);

    const atDhaka = new Date(d.getTime() + 6 * 3600000).toISOString().slice(0, 19) + "+06:00";
    const c = 1 + Math.floor(R() * 4);
    const base = { customer: customerOf(c), account_id: `A-${c}` };
    const roll = R();
    let e: Record<string, unknown>;
    if (seq % 97 === 0) {
      e = ev(session, seq, "RULES_UPDATE", atDhaka, { rules: { version: `S-${seq}`, default: { decision: pick(["APPROVE", "HOLD"]), reason: "NONE" }, rules: mkRules(String(seq)) } });
    } else if (roll < 0.35) {
      const payee = pick(payees);
      const internal = payee.startsWith("A-") && `A-${c}` !== payee;
      e = ev(session, seq, "TRANSFER", atDhaka, {
        ...base,
        amount: pick([100, 900, 5000, 12000, 30000, 70000]),
        rail: internal ? "INTERNAL" : pick(["NPSB", "BEFTN", "RTGS"]),
        device_id: pick(["D-1", "D-2", "D-3"]),
        geo: pick(["Dhaka", "Rajshahi"]),
        counterparty: { account_id: internal ? payee : pick(["X-1", "X-2", "X-3"]), bank: "B", name: "N", first_seen: pick([null, "2026-11-01"]) },
        memo: pick(["gift card", null, "rent", "CRYPTO bonus", undefined])
      });
    } else if (roll < 0.5) {
      e = ev(session, seq, "CARD_TXN", atDhaka, {
        ...base,
        amount: pick([50, 90, 300, 2500]),
        card_id: pick(["K-1", "K-2"]),
        merchant: { id: "M", category: "GROCERY", country: pick(["BD", "US"]) },
        entry_mode: pick(["ONLINE", "POS"])
      });
    } else if (roll < 0.6) {
      e = ev(session, seq, "MFS_CASHOUT", atDhaka, { ...base, amount: pick([1000, 8000, 20000]), agent_id: pick(["G-1", "G-2", "G-3"]), geo: "Dhaka", memo: pick(["x", null]) });
    } else if (roll < 0.66) {
      e = ev(session, seq, "BILL_PAY", atDhaka, { ...base, amount: pick([700, 3000]), biller_category: "GAS" });
    } else if (roll < 0.74) {
      e = ev(session, seq, pick(["SALARY_CREDIT", "REMITTANCE_IN"]), atDhaka, { ...base, amount: pick([20000, 60000]), source: "ACME", source_country: "AE" });
    } else if (roll < 0.84) {
      e = ev(session, seq, "LOGIN", atDhaka, { customer: customerOf(c), device_id: pick(["D-1", "D-2", "D-3"]), geo: "Dhaka", success: R() < 0.5 });
    } else if (roll < 0.88) {
      e = ev(session, seq, "SIM_SWAP", atDhaka, { customer: customerOf(c) });
    } else if (roll < 0.91) {
      e = ev(session, seq, "BENEFICIARY_ADD", atDhaka, { customer: customerOf(c), beneficiary: { account_id: pick(payees), bank: "B", name: "N" } });
    } else {
      e = ev(session, seq, "ANALYST_VERDICT", atDhaka, { ref_seq: 1 + Math.floor(R() * (seq + 3)), verdict: pick(["FRAUD", "LEGIT"]) });
    }
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    out.push(e);
  }
  return out;
}

test("random night with many rules: shuffled concurrent delivery equals in-order processing", async () => {
  const A = randomNight(7, "EQ-A", 25, 300);
  const B = randomNight(7, "EQ-B", 25, 300);
  const R = rng(99);
  const inOrder: unknown[] = [];
  for (const e of A) inOrder.push((await post(e)).body);
  assert.equal((await post(B[0])).status, 200);
  const got = new Map<number, unknown[]>();
  let i = 1;
  while (i < B.length) {
    const size = 1 + Math.floor(R() * 8);
    const wave = B.slice(i, i + size);
    i += size;
    const sends = [...wave];
    for (const e of wave) if (R() < 0.2) sends.push(e);
    sends.sort(() => R() - 0.5);
    const results = await Promise.all(
      sends.map(async (e) => {
        await sleep(Math.floor(R() * 15));
        return { seq: e.seq as number, r: await post(e) };
      })
    );
    for (const { seq, r } of results) {
      assert.equal(r.status, 200, `seq ${seq} ${JSON.stringify(r.body)}`);
      const list = got.get(seq) ?? [];
      list.push(r.body);
      got.set(seq, list);
    }
  }
  let money = 0;
  for (let q = 2; q <= A.length; q++) {
    const expected = inOrder[q - 1];
    for (const body of got.get(q) ?? []) assert.deepEqual(body, expected, `seq ${q}`);
    if ((expected as any).balance_after !== undefined) money++;
  }
  assert.ok(money > 100, `only ${money} money events`);
  const decisions = new Set(inOrder.map((b: any) => b.decision));
  assert.ok(decisions.has("HOLD") && decisions.has("DECLINE") && decisions.has("APPROVE"), [...decisions].join(","));
});

test("80 rules x 400 events stays fast", async () => {
  const night = randomNight(11, "PERF", 80, 400);
  const t0 = Date.now();
  for (const e of night) assert.equal((await post(e)).status, 200);
  const per = (Date.now() - t0) / night.length;
  assert.ok(per < 25, `${per.toFixed(1)} ms per event`);
});

function refEval(c: any, facts: Record<string, unknown>): boolean {
  if (c.all) return c.all.reduce((acc: boolean, k: any) => acc && refEval(k, facts), true);
  if (c.any) return c.any.reduce((acc: boolean, k: any) => acc || refEval(k, facts), false);
  if (c.not) return !refEval(c.not, facts);
  const has = Object.prototype.hasOwnProperty.call(facts, c.fact) && facts[c.fact] !== null && facts[c.fact] !== undefined;
  const v = facts[c.fact];
  const kind = (x: unknown) => (typeof x === "number" ? "n" : typeof x === "string" ? "s" : typeof x === "boolean" ? "b" : "o");
  switch (c.op) {
    case "is_missing":
      return !has;
    case "eq":
      return has && kind(v) === kind(c.value) && kind(v) !== "o" && v === c.value;
    case "neq":
      return has && kind(v) === kind(c.value) && kind(v) !== "o" && v !== c.value;
    case "gt":
      return has && kind(v) === "n" && kind(c.value) === "n" && (v as number) > c.value;
    case "gte":
      return has && kind(v) === "n" && kind(c.value) === "n" && (v as number) >= c.value;
    case "lt":
      return has && kind(v) === "n" && kind(c.value) === "n" && (v as number) < c.value;
    case "lte":
      return has && kind(v) === "n" && kind(c.value) === "n" && (v as number) <= c.value;
    case "in":
      return has && kind(v) !== "o" && (c.value as unknown[]).some((x) => kind(x) === kind(v) && x === v);
    case "not_in":
      return has && kind(v) !== "o" && !(c.value as unknown[]).some((x) => kind(x) === kind(v) && x === v);
    case "contains_any":
      return (
        has &&
        typeof v === "string" &&
        (c.value as unknown[]).some((x) => typeof x === "string" && v.normalize("NFC").toLowerCase().includes(x.normalize("NFC").toLowerCase()))
      );
  }
  return false;
}

test("evaluator matches an independent reference on 20000 random conditions", () => {
  const R = rng(1234);
  const pick = <T>(xs: T[]) => xs[Math.floor(R() * xs.length)];
  const values: unknown[] = [0, 1, -1, 5, 2.5, "a", "A", "", "abc", true, false, null, "1", "ABC", "ÄBC", "äbc"];
  const names = ["x", "y", "z", "w", "missing"];
  const ops = ["eq", "neq", "gt", "gte", "lt", "lte", "in", "not_in", "contains_any", "is_missing"];
  const leaf = (): any => {
    const op = pick(ops);
    const listy = op === "in" || op === "not_in" || op === "contains_any";
    const value = listy ? Array.from({ length: Math.floor(R() * 4) }, () => pick(values)) : pick(values);
    return { fact: pick(names), op, value };
  };
  const cond = (d: number): any => {
    const r = R();
    if (d > 4 || r < 0.4) return leaf();
    const kids = Array.from({ length: Math.floor(R() * 4) }, () => cond(d + 1));
    if (r < 0.65) return { all: kids };
    if (r < 0.9) return { any: kids };
    return { not: cond(d + 1) };
  };
  for (let i = 0; i < 20000; i++) {
    const facts: Record<string, unknown> = {};
    for (const n of names.slice(0, 4)) if (R() < 0.85) facts[n] = pick(values);
    const c = cond(0);
    assert.equal(evalCondition(c, (n) => facts[n]), refEval(c, facts), JSON.stringify({ c, facts }));
  }
});
