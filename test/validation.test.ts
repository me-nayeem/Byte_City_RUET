import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOMER, ev, post, start, startServer, stopServer, transfer, ts } from "./helpers";

const S = "S-VAL";

before(async () => {
  await startServer();
  const r = await post(start(S));
  assert.equal(r.status, 200);
});
after(stopServer);

const err = async (body: unknown, status: number, code: string) => {
  const r = await post(body);
  assert.equal(r.status, status, `expected ${status} ${code} for ${typeof body === "string" ? body : JSON.stringify(body)}`);
  assert.deepEqual(r.body, { error: code });
};

test("malformed bodies", async () => {
  for (const b of ["{bad", "[]", "42", "null", "", '"str"', "[{}]", "{\"a\":1,}"]) await err(b, 400, "MALFORMED_JSON");
});

test("unknown session", async () => {
  await err(transfer("S-NOPE", 2, ts("22:10"), 100), 400, "UNKNOWN_SESSION");
});

test("missing fields", async () => {
  const t = transfer(S, 2, ts("22:10"), 100) as any;
  for (const k of ["session_id", "seq", "type", "ts", "received_at", "customer", "account_id", "amount", "rail", "device_id", "geo", "counterparty"]) {
    const b = { ...t };
    delete b[k];
    await err(b, 400, "MISSING_FIELD");
    await err({ ...t, [k]: null }, 400, "MISSING_FIELD");
  }
  const noFirstSeen = { ...t, counterparty: { account_id: "X-1", bank: "B", name: "N" } };
  await err(noFirstSeen, 400, "MISSING_FIELD");
  const noCustId = { ...t, customer: { ...CUSTOMER, id: undefined } };
  await err(JSON.parse(JSON.stringify(noCustId)), 400, "MISSING_FIELD");
});

test("invalid fields", async () => {
  const t = transfer(S, 2, ts("22:10"), 100) as any;
  const cases: Record<string, unknown>[] = [
    { amount: "100" },
    { amount: 0 },
    { amount: -5 },
    { amount: 10.5 },
    { amount: true },
    { rail: "SWIFT" },
    { seq: "2" },
    { seq: 0 },
    { seq: 1.5 },
    { ts: "2026-12-10 22:10:00" },
    { ts: "2026-12-10T22:10:00Z" },
    { ts: "2026-13-10T22:10:00+06:00" },
    { ts: "2026-02-30T22:10:00+06:00" },
    { received_at: "2026-12-10T22:09:00+06:00" },
    { memo: 5 },
    { customer: { ...CUSTOMER, segment: "VIP" } },
    { customer: { ...CUSTOMER, age_band: "60" } },
    { customer: "C-1" },
    { counterparty: { account_id: "X-1", bank: "B", name: "N", first_seen: "2026-1-1" } },
    { counterparty: [] },
    { session_id: 5 }
  ];
  for (const c of cases) await err({ ...t, ...c }, 400, "INVALID_FIELD");
  await err(ev(S, 2, "LOGIN", ts("22:10"), { customer: CUSTOMER, device_id: "D", geo: "G", success: "false" }), 400, "INVALID_FIELD");
  await err(ev(S, 2, "ANALYST_VERDICT", ts("22:10"), { ref_seq: 1, verdict: "MAYBE" }), 400, "INVALID_FIELD");
  await err(
    ev(S, 2, "CARD_TXN", ts("22:10"), {
      customer: CUSTOMER,
      account_id: "A-1",
      amount: 5,
      card_id: "K",
      merchant: { id: "M", category: "G", country: "BD" },
      entry_mode: "ATM"
    }),
    400,
    "INVALID_FIELD"
  );
});

test("unknown type and account", async () => {
  await err({ ...transfer(S, 2, ts("22:10"), 100), type: "WIRE" }, 400, "UNKNOWN_TYPE");
  await err(transfer(S, 2, ts("22:10"), 100, { account_id: "A-9" }), 400, "UNKNOWN_ACCOUNT");
  await err(
    transfer(S, 2, ts("22:10"), 100, { rail: "INTERNAL", counterparty: { account_id: "A-9", bank: "B", name: "N", first_seen: null } }),
    400,
    "UNKNOWN_ACCOUNT"
  );
});

test("valid optional shapes and 400s leave no trace", async () => {
  const ok = transfer(S, 2, ts("22:10"), 100, { counterparty: { account_id: "X-1", bank: "B", name: "N", first_seen: null }, extra_field: { a: 1 } }) as any;
  delete ok.memo;
  const r = await post(ok);
  assert.equal(r.status, 200);
  assert.equal(r.body.decision, "APPROVE");
  assert.equal(r.body.balance_after, 99900);
  const r2 = await post(transfer(S, 3, ts("22:11"), 100, { memo: null }));
  assert.equal(r2.status, 200);
  assert.equal(r2.body.balance_after, 99800);
});
