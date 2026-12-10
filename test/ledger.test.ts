import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOMER, CUSTOMER2, ev, post, start, startServer, stopServer, transfer, ts } from "./helpers";

before(startServer);
after(stopServer);

const RULES = [
  { id: "R-HOLD", priority: 10, enabled: true, text: "If the amount is 50000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest." },
  {
    id: "R-DEC",
    priority: 20,
    enabled: true,
    text: "If the amount is 90000 Taka or more, decline it as an account takeover, freeze the account, and don't check any further rules."
  },
  { id: "R-OFF", priority: 5, enabled: false, text: "If the amount is 1 Taka or more, decline it as card testing, and don't check any further rules." }
];

test("holds, capacity, verdicts, internal, freeze", async () => {
  const S = "S-LEDGER";
  const st = start(S, RULES, {
    hold_capacity_per_hour: 2,
    accounts: [
      { account_id: "A-1", customer_id: "C-1", balance: 300000 },
      { account_id: "A-2", customer_id: "C-2", balance: 1000 }
    ]
  });
  assert.equal((await post(st)).body.decision, "ACK");
  const expect = async (body: unknown, want: Record<string, unknown>) => {
    const r = await post(body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    for (const [k, v] of Object.entries(want)) assert.deepEqual(r.body[k], v, `${(body as any).seq} ${k}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  await expect(transfer(S, 2, ts("23:00"), 60000), { decision: "HOLD", reason_codes: ["MULE_ACTIVITY"], matched_rules: ["R-HOLD"], balance_after: 240000, actions: [] });
  await expect(transfer(S, 3, ts("23:10"), 60000), { decision: "HOLD", balance_after: 180000 });
  await expect(transfer(S, 4, ts("23:20"), 60000), {
    decision: "APPROVE",
    reason_codes: ["HOLD_CAPACITY_EXCEEDED"],
    matched_rules: ["R-HOLD"],
    balance_after: 120000
  });
  await expect(ev(S, 5, "ANALYST_VERDICT", ts("23:25"), { ref_seq: 2, verdict: "FRAUD" }), { decision: "ACK", reason_codes: ["NONE"], matched_rules: [], actions: [] });
  await expect(transfer(S, 6, ts("23:30"), 10), { decision: "APPROVE", reason_codes: ["NONE"], matched_rules: [], balance_after: 179990 });
  await expect(transfer(S, 7, ts("23:40"), 50000), { decision: "APPROVE", reason_codes: ["HOLD_CAPACITY_EXCEEDED"], balance_after: 129990 });
  await expect(transfer(S, 8, ts("00:05", "2026-12-11"), 50000), { decision: "HOLD", balance_after: 79990 });
  await expect(
    transfer(S, 9, ts("00:06", "2026-12-11"), 100, { rail: "INTERNAL", counterparty: { account_id: "A-2", bank: "Byte City Bank", name: "C2", first_seen: null } }),
    { decision: "APPROVE", balance_after: 79890 }
  );
  await expect(
    ev(S, 10, "BILL_PAY", ts("00:07", "2026-12-11"), { customer: CUSTOMER2, account_id: "A-2", amount: 1100, biller_category: "ELECTRICITY" }),
    { decision: "APPROVE", balance_after: 0 }
  );
  await expect(transfer(S, 11, ts("00:08", "2026-12-11"), 95000), {
    decision: "DECLINE",
    reason_codes: ["INSUFFICIENT_FUNDS"],
    matched_rules: [],
    actions: [],
    balance_after: 79890
  });
  await expect(
    ev(S, 12, "SALARY_CREDIT", ts("00:09", "2026-12-11"), { customer: CUSTOMER, account_id: "A-1", amount: 100000, source: "ACME" }),
    { decision: "APPROVE", reason_codes: ["NONE"], balance_after: 179890 }
  );
  await expect(transfer(S, 13, ts("00:10", "2026-12-11"), 95000), {
    decision: "DECLINE",
    reason_codes: ["MULE_ACTIVITY", "ACCOUNT_TAKEOVER"],
    matched_rules: ["R-HOLD", "R-DEC"],
    actions: [{ type: "FREEZE", account_id: "A-1" }],
    balance_after: 179890
  });
  await expect(transfer(S, 14, ts("00:11", "2026-12-11"), 10), { decision: "DECLINE", reason_codes: ["ACCOUNT_FROZEN"], matched_rules: [], balance_after: 179890 });
  await expect(
    ev(S, 15, "REMITTANCE_IN", ts("00:12", "2026-12-11"), { customer: CUSTOMER, account_id: "A-1", amount: 500, source_country: "AE" }),
    { decision: "APPROVE", balance_after: 180390 }
  );
  await expect(ev(S, 16, "ANALYST_VERDICT", ts("00:13", "2026-12-11"), { ref_seq: 8, verdict: "LEGIT" }), { decision: "ACK" });
  await expect(ev(S, 17, "ANALYST_VERDICT", ts("00:14", "2026-12-11"), { ref_seq: 8, verdict: "FRAUD" }), { decision: "ACK" });
  await expect(transfer(S, 18, ts("00:15", "2026-12-11"), 10), { decision: "DECLINE", reason_codes: ["ACCOUNT_FROZEN"], balance_after: 180390 });
});

test("internal hold credited on LEGIT, fraud payee marked from declined transfer", async () => {
  const S = "S-LEDGER2";
  const rules = [
    { id: "R-H", priority: 1, enabled: true, text: "If the amount is 20000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest." },
    { id: "R-F", priority: 2, enabled: true, text: "If the analysts have confirmed this payee as a fraudster, decline it as mule activity, and keep checking the rest." }
  ];
  await post(start(S, rules));
  const internalCp = { account_id: "A-2", bank: "Byte City Bank", name: "C2", first_seen: null };
  let r = await post(transfer(S, 2, ts("22:10"), 20000, { rail: "INTERNAL", counterparty: internalCp }));
  assert.equal(r.body.decision, "HOLD");
  assert.deepEqual(r.body.facts, { "counterparty.confirmed_fraud": false });
  r = await post(ev(S, 3, "ANALYST_VERDICT", ts("22:11"), { ref_seq: 2, verdict: "LEGIT" }));
  r = await post(ev(S, 4, "BILL_PAY", ts("22:12"), { customer: CUSTOMER2, account_id: "A-2", amount: 19000, biller_category: "GAS" }));
  assert.equal(r.body.decision, "APPROVE");
  assert.equal(r.body.balance_after, 6000);
  r = await post(transfer(S, 5, ts("22:13"), 10, { counterparty: { account_id: "X-BAD", bank: "B", name: "N", first_seen: null } }));
  assert.equal(r.body.decision, "APPROVE");
  r = await post(ev(S, 6, "ANALYST_VERDICT", ts("22:14"), { ref_seq: 5, verdict: "FRAUD" }));
  r = await post(transfer(S, 7, ts("22:15"), 10, { counterparty: { account_id: "X-BAD", bank: "B", name: "N", first_seen: null } }));
  assert.equal(r.body.decision, "DECLINE");
  assert.deepEqual(r.body.matched_rules, ["R-F"]);
  assert.deepEqual(r.body.facts, { "counterparty.confirmed_fraud": true });
  assert.equal(r.body.balance_after, 80000 - 10);
  r = await post(ev(S, 8, "ANALYST_VERDICT", ts("22:16"), { ref_seq: 99, verdict: "FRAUD" }));
  assert.equal(r.body.decision, "ACK");
});
