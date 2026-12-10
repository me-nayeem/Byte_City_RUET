import { Ev } from "../domain/events";
import { getPath } from "../util/path";

export type Agg = "count" | "distinct" | "sum" | "max" | "latest" | "since";

export interface FeatureSpec {
  types: string[];
  key: string;
  filter?: (ev: Ev) => boolean;
  window?: number;
  inc?: boolean;
  agg: Agg;
  field?: string;
}

const OUT4 = ["TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY"];
const failed = (ev: Ev) => ev.success === false;
const succeeded = (ev: Ev) => ev.success === true;
const amountAtLeast = (n: number) => (ev: Ev) => typeof ev.amount === "number" && ev.amount >= n;
const amountAtMost = (n: number) => (ev: Ev) => typeof ev.amount === "number" && ev.amount <= n;
const newPayee = (ev: Ev) => {
  const fs = getPath(ev, "counterparty.first_seen");
  return fs === undefined || fs === null;
};

export const FEATURES = new Map<string, FeatureSpec>();

function def(name: string, spec: FeatureSpec): void {
  FEATURES.set(name, spec);
}

def("f.agents_90m", { types: ["MFS_CASHOUT"], key: "account_id", window: 90, inc: true, agg: "distinct", field: "agent_id" });
def("f.bills_20m", { types: ["BILL_PAY"], key: "account_id", window: 20, agg: "count" });
def("f.card_30m", { types: ["CARD_TXN"], key: "card_id", window: 30, agg: "count" });
def("f.card_cnt_5m", { types: ["CARD_TXN"], key: "card_id", window: 5, agg: "count" });
def("f.card_count_10m", { types: ["CARD_TXN"], key: "card_id", window: 10, agg: "count" });
def("f.card_max_120m", { types: ["CARD_TXN"], key: "card_id", window: 120, inc: true, agg: "max", field: "amount" });
def("f.card_max_30m", { types: ["CARD_TXN"], key: "card_id", window: 30, agg: "max", field: "amount" });
def("f.card_txn_15m", { types: ["CARD_TXN"], key: "card_id", window: 15, agg: "count" });
def("f.cash_count_60m", { types: ["MFS_CASHOUT"], key: "customer.id", window: 60, agg: "count" });
def("f.cash_max_45m", { types: ["MFS_CASHOUT"], key: "account_id", window: 45, agg: "max", field: "amount" });
def("f.cashouts_10m", { types: ["MFS_CASHOUT"], key: "account_id", window: 10, agg: "count" });
def("f.cp_senders_30m", { types: ["TRANSFER"], key: "counterparty.account_id", window: 30, inc: true, agg: "distinct", field: "account_id" });
def("f.cust_amt_60m", { types: ["TRANSFER", "LOGIN"], key: "customer.id", window: 60, agg: "sum", field: "amount" });
def("f.dev_big_60m", { types: ["TRANSFER", "MFS_CASHOUT"], key: "device_id", filter: amountAtLeast(10000), window: 60, agg: "count" });
def("f.dev_fail_30m", { types: ["LOGIN"], key: "device_id", filter: failed, window: 30, agg: "count" });
def("f.dev_people_60m", { types: ["LOGIN", "TRANSFER"], key: "device_id", window: 60, agg: "distinct", field: "customer.id" });
def("f.devices_60m", { types: ["LOGIN"], key: "customer.id", window: 60, agg: "distinct", field: "device_id" });
def("f.failed_25m", { types: ["LOGIN"], key: "customer.id", filter: failed, window: 25, agg: "count" });
for (const n of [20, 30, 45, 60]) {
  def(`f.failed_logins_${n}m`, { types: ["LOGIN"], key: "customer.id", filter: failed, window: n, agg: "count" });
}
def("f.last_memo", { types: ["TRANSFER"], key: "account_id", agg: "latest", field: "memo" });
def("f.last_out_memo", { types: ["TRANSFER", "MFS_CASHOUT"], key: "account_id", agg: "latest", field: "memo" });
def("f.last_reset_method", { types: ["PASSWORD_RESET"], key: "customer.id", agg: "latest", field: "method" });
def("f.mins_since_device_change", { types: ["DEVICE_CHANGE"], key: "customer.id", agg: "since" });
def("f.mins_since_fail", { types: ["LOGIN"], key: "customer.id", filter: failed, agg: "since" });
def("f.mins_since_login", { types: ["LOGIN"], key: "customer.id", filter: succeeded, agg: "since" });
def("f.mins_since_out", { types: OUT4, key: "account_id", agg: "since" });
def("f.mins_since_reset", { types: ["PASSWORD_RESET"], key: "customer.id", agg: "since" });
def("f.mins_since_sim_swap", { types: ["SIM_SWAP"], key: "customer.id", agg: "since" });
def("f.new_device", { types: ["DEVICE_CHANGE"], key: "customer.id", agg: "latest", field: "new_device_id" });
def("f.out_cnt_60m", { types: OUT4, key: "account_id", window: 60, agg: "count" });
for (const n of [10, 15, 20, 25, 30]) {
  def(`f.out_count_${n}m`, { types: OUT4, key: "account_id", window: n, agg: "count" });
}
def("f.out_new_sum_90m", { types: ["TRANSFER"], key: "account_id", filter: newPayee, window: 90, agg: "sum", field: "amount" });
def("f.out_sum_30m_inc", { types: OUT4, key: "account_id", window: 30, inc: true, agg: "sum", field: "amount" });
for (const n of [15, 30, 60, 90]) {
  def(`f.out_sum_${n}m`, { types: OUT4, key: "account_id", window: n, agg: "sum", field: "amount" });
}
def("f.payers_60m", { types: ["TRANSFER"], key: "counterparty.account_id", window: 60, agg: "distinct", field: "account_id" });
def("f.senders_15m", { types: ["TRANSFER"], key: "counterparty.account_id", window: 15, inc: true, agg: "distinct", field: "account_id" });
def("f.senders_to_cp_60m", { types: ["TRANSFER"], key: "counterparty.account_id", window: 60, inc: true, agg: "distinct", field: "account_id" });
def("f.small_card_10m", { types: ["CARD_TXN"], key: "card_id", filter: amountAtMost(100), window: 10, agg: "count" });
def("f.tr_max_60m", { types: ["TRANSFER"], key: "account_id", window: 60, agg: "max", field: "amount" });
