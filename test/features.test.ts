import "./env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { processEvent } from "../src/engine/pipeline";
import { FactContext } from "../src/facts/context";
import { createSession } from "../src/session/store";
import { parseTs } from "../src/util/time";
import { CUSTOMER, ev, start, transfer, ts } from "./helpers";

const S = "S-FEAT";

function build() {
  const s = createSession(start(S));
  const card = (seq: number, at: string, amount: number) =>
    ev(S, seq, "CARD_TXN", at, {
      customer: CUSTOMER,
      account_id: "A-1",
      amount,
      card_id: "K-1",
      merchant: { id: "M", category: "GROCERY", country: "BD" },
      entry_mode: "POS"
    });
  const events = [
    ev(S, 2, "LOGIN", ts("22:00"), { customer: CUSTOMER, device_id: "D-1", geo: "Dhaka", success: false }),
    ev(S, 3, "LOGIN", ts("22:10"), { customer: CUSTOMER, device_id: "D-2", geo: "Dhaka", success: false }),
    ev(S, 4, "LOGIN", ts("22:20"), { customer: CUSTOMER, device_id: "D-1", geo: "Dhaka", success: true }),
    ev(S, 5, "SIM_SWAP", ts("22:25"), { customer: CUSTOMER }),
    ev(S, 6, "PASSWORD_RESET", ts("22:26"), { customer: CUSTOMER, device_id: "D-1", method: "CALL_CENTER" }),
    ev(S, 7, "DEVICE_CHANGE", ts("22:27"), { customer: CUSTOMER, old_device_id: "D-1", new_device_id: "D-9" }),
    ev(S, 8, "BENEFICIARY_ADD", ts("22:28"), { customer: CUSTOMER, beneficiary: { account_id: "X-5", bank: "B", name: "N" } }),
    card(9, ts("22:30"), 50),
    card(10, ts("22:35"), 80),
    ev(S, 11, "MFS_CASHOUT", ts("22:36"), { customer: CUSTOMER, account_id: "A-1", amount: 2000, agent_id: "G-1", geo: "Dhaka", memo: "cash1" }),
    transfer(S, 12, ts("22:40"), 12000, { memo: null, counterparty: { account_id: "X-5", bank: "B", name: "N", first_seen: null } }),
    ev(S, 13, "BILL_PAY", ts("22:41"), { customer: CUSTOMER, account_id: "A-1", amount: 500, biller_category: "GAS" })
  ];
  for (const e of events) processEvent(s, e);
  return { s, card };
}

test("features on a transfer", () => {
  const { s } = build();
  const cur = transfer(S, 14, ts("22:45"), 1000, { counterparty: { account_id: "X-5", bank: "B", name: "N", first_seen: "2026-12-01" } });
  const ctx = new FactContext(s, cur, parseTs(cur.ts)!, s.balances.get("A-1")!);
  const want: Record<string, unknown> = {
    "f.failed_logins_45m": 2,
    "f.failed_logins_30m": 0,
    "f.failed_logins_60m": 2,
    "f.failed_25m": 0,
    "f.dev_fail_30m": 0,
    "f.mins_since_fail": 35,
    "f.mins_since_login": 25,
    "f.mins_since_sim_swap": 20,
    "f.mins_since_reset": 19,
    "f.last_reset_method": "CALL_CENTER",
    "f.mins_since_device_change": 18,
    "f.new_device": "D-9",
    "counterparty.mins_since_beneficiary_add": 17,
    "f.devices_60m": 2,
    "f.dev_people_60m": 1,
    "f.card_30m": undefined,
    "f.card_max_120m": undefined,
    "f.out_count_10m": 4,
    "f.out_count_15m": 5,
    "f.out_cnt_60m": 5,
    "f.out_sum_15m": 14630,
    "f.out_sum_30m_inc": 15630,
    "f.mins_since_out": 4,
    "f.tr_max_60m": 12000,
    "f.out_new_sum_90m": 12000,
    "f.last_memo": undefined,
    "f.last_out_memo": undefined,
    "f.cust_amt_60m": 12000,
    "f.dev_big_60m": 1,
    "f.senders_15m": 1,
    "f.senders_to_cp_60m": 1,
    "f.cp_senders_30m": 1,
    "f.payers_60m": 1,
    "f.cash_count_60m": 1,
    "f.cashouts_10m": 1,
    "f.cash_max_45m": 2000,
    "f.agents_90m": 1,
    "f.bills_20m": 1,
    "f.failed_logins_15m": undefined,
    "counterparty.is_new": false,
    "counterparty.first_seen_days": 9,
    "counterparty.confirmed_fraud": false,
    "txn.geo_is_home": false,
    "txn.hour": 22,
    "account.balance": 85370,
    "txn.amount_pct_of_monthly_avg": 3,
    "event.amount": 1000,
    "event.memo": undefined,
    "event.counterparty.first_seen": "2026-12-01",
    "event.customer.segment": "SALARIED",
    "undefined.risk": undefined
  };
  for (const [k, v] of Object.entries(want)) assert.deepEqual(ctx.get(k), v, k);
});

test("features on card payment and cash-out", () => {
  const { s, card } = build();
  const cur = card(14, ts("22:50"), 40);
  const ctx = new FactContext(s, cur, parseTs(cur.ts)!, s.balances.get("A-1")!);
  const want: Record<string, unknown> = {
    "f.card_30m": 2,
    "f.card_max_120m": 80,
    "f.card_max_30m": 80,
    "f.small_card_10m": 0,
    "f.card_cnt_5m": 0,
    "f.card_count_10m": 0,
    "f.card_txn_15m": 1,
    "txn.geo_is_home": undefined,
    "f.dev_big_60m": undefined,
    "counterparty.is_new": undefined,
    "f.senders_15m": undefined,
    "f.out_sum_30m_inc": 50 + 80 + 2000 + 12000 + 500 + 40
  };
  for (const [k, v] of Object.entries(want)) assert.deepEqual(ctx.get(k), v, k);
  const mfs = ev(S, 15, "MFS_CASHOUT", ts("22:55"), { customer: CUSTOMER, account_id: "A-1", amount: 100, agent_id: "G-2", geo: "Rajshahi" });
  const ctx2 = new FactContext(s, mfs, parseTs(mfs.ts)!, 0);
  assert.equal(ctx2.get("f.agents_90m"), 2);
  assert.equal(ctx2.get("f.dev_big_60m"), undefined);
  assert.equal(ctx2.get("txn.geo_is_home"), true);
  assert.equal(ctx2.get("f.last_out_memo"), undefined);
  assert.equal(ctx2.get("f.cash_max_45m"), 2000);
});

test("window boundaries are inclusive", () => {
  const s = createSession(start("S-WIN"));
  processEvent(s, ev("S-WIN", 2, "LOGIN", "2026-12-10T22:00:00+06:00", { customer: CUSTOMER, device_id: "D", geo: "G", success: false }));
  processEvent(s, ev("S-WIN", 3, "LOGIN", "2026-12-10T22:00:01+06:00", { customer: CUSTOMER, device_id: "D", geo: "G", success: false }));
  const at = (t: string) => {
    const cur = transfer("S-WIN", 4, t, 1);
    return new FactContext(s, cur, parseTs(t)!, 100000);
  };
  assert.equal(at("2026-12-10T22:20:00+06:00").get("f.failed_logins_20m"), 2);
  assert.equal(at("2026-12-10T22:20:01+06:00").get("f.failed_logins_20m"), 1);
  assert.equal(at("2026-12-10T22:20:02+06:00").get("f.failed_logins_20m"), 0);
  assert.equal(at("2026-12-10T22:15:59+06:00").get("f.mins_since_fail"), 15);
});
