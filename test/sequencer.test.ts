import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOMER, ev, post, sleep, start, startServer, stopServer, transfer, ts } from "./helpers";

before(startServer);
after(stopServer);

const login = (s: string, seq: number, at: string, success = false) =>
  ev(s, seq, "LOGIN", at, { customer: CUSTOMER, device_id: "D-1", geo: "Dhaka", success });

test("out of order, duplicates, mismatch", async () => {
  const S = "S-SEQ1";
  assert.equal((await post(start(S))).status, 200);
  const [r3, r2] = await Promise.all([post(transfer(S, 3, ts("22:10"), 1000)), (async () => (await sleep(30), post(login(S, 2, ts("22:05")))))()]);
  assert.equal(r2.body.decision, "ACK");
  assert.equal(r3.body.decision, "APPROVE");
  assert.equal(r3.body.balance_after, 99000);
  const dup = await post(transfer(S, 3, ts("22:10"), 1000));
  assert.deepEqual(dup.body, r3.body);
  const dupLate = await post({ ...transfer(S, 3, ts("22:10"), 1000), received_at: ts("22:15") });
  assert.deepEqual(dupLate.body, r3.body);
  const mm = await post(transfer(S, 3, ts("22:10"), 2000));
  assert.equal(mm.status, 409);
  assert.deepEqual(mm.body, { error: "PAYLOAD_MISMATCH" });
  const again = await post(transfer(S, 3, ts("22:10"), 1000));
  assert.deepEqual(again.body, r3.body);
  const startDup = await post(start(S));
  assert.equal(startDup.status, 200);
  assert.equal(startDup.body.decision, "ACK");
  const startMm = await post(start(S, [], { hold_capacity_per_hour: 9 }));
  assert.equal(startMm.status, 409);
});

test("gap timeout, stale seq, buffered duplicates", async () => {
  const S = "S-SEQ2";
  await post(start(S));
  await post(login(S, 2, ts("22:01")));
  const t0 = Date.now();
  const r4 = await post(transfer(S, 4, ts("22:10"), 500));
  const waited = Date.now() - t0;
  assert.equal(r4.status, 200);
  assert.ok(waited >= 250, `waited ${waited}`);
  assert.equal(r4.body.balance_after, 99500);
  const late = await post(login(S, 3, ts("22:05")));
  assert.equal(late.status, 409);
  assert.deepEqual(late.body, { error: "STALE_SEQ" });
  const late2 = await post(login(S, 3, ts("22:05")));
  assert.deepEqual(late2.body, { error: "STALE_SEQ" });
  const pA = post(transfer(S, 6, ts("22:20"), 100));
  await sleep(20);
  const pB = post(transfer(S, 6, ts("22:20"), 100));
  await sleep(20);
  const mm = await post(transfer(S, 6, ts("22:20"), 999));
  assert.equal(mm.status, 409);
  const r5 = await post(login(S, 5, ts("22:15")));
  assert.equal(r5.body.decision, "ACK");
  const [a, b] = await Promise.all([pA, pB]);
  assert.deepEqual(a.body, b.body);
  assert.equal(a.body.balance_after, 99400);
});

test("two consecutive lost seqs and isolation across sessions", async () => {
  const S1 = "S-SEQ3";
  const S2 = "S-SEQ4";
  await Promise.all([post(start(S1)), post(start(S2))]);
  const [x, y] = await Promise.all([post(transfer(S1, 4, ts("22:10"), 700)), post(transfer(S2, 2, ts("22:10"), 300))]);
  assert.equal(x.body.balance_after, 99300);
  assert.equal(y.body.balance_after, 99700);
  assert.equal((await post(login(S1, 2, ts("22:02")))).status, 409);
  assert.equal((await post(login(S1, 3, ts("22:03")))).status, 409);
});

test("rush of 30 concurrent requests on one account", async () => {
  const S = "S-RUSH";
  await post(start(S));
  const seqs = Array.from({ length: 30 }, (_, i) => i + 2);
  const shuffled = [...seqs].sort(() => Math.random() - 0.5);
  const results = await Promise.all(
    shuffled.map((q) => post(transfer(S, q, `2026-12-10T22:${String(10 + q).padStart(2, "0")}:00+06:00`, 4000)))
  );
  const bySeq = new Map(shuffled.map((q, i) => [q, results[i]]));
  for (const q of seqs) {
    const r = bySeq.get(q)!;
    if (q <= 26) {
      assert.equal(r.body.decision, "APPROVE", `seq ${q}`);
      assert.equal(r.body.balance_after, 100000 - 4000 * (q - 1));
    } else {
      assert.equal(r.body.decision, "DECLINE", `seq ${q}`);
      assert.deepEqual(r.body.reason_codes, ["INSUFFICIENT_FUNDS"]);
      assert.equal(r.body.balance_after, 0);
    }
  }
});
