import { Ev, MONEY_OUT } from "../domain/events";
import { Session } from "../session/types";
import { getPath } from "../util/path";
import { dayIndex, dhakaDate, dhakaHour } from "../util/time";
import { FEATURES } from "./featureSpecs";
import { computeFeature } from "./features";

type Builtin = (c: FactContext) => unknown;

const isOut = (c: FactContext) => MONEY_OUT.has(c.ev.type);
const isTransfer = (c: FactContext) => c.ev.type === "TRANSFER";

const BUILTINS: Record<string, Builtin> = {
  "account.balance": (c) => (isOut(c) ? c.balanceBefore : undefined),
  "txn.hour": (c) => (isOut(c) ? dhakaHour(c.ev.ts) : undefined),
  "txn.geo_is_home": (c) => {
    if (!isOut(c) || typeof c.ev.geo !== "string") return undefined;
    const home = getPath(c.ev, "customer.home_geo");
    return c.ev.geo === home;
  },
  "txn.amount_pct_of_monthly_avg": (c) => {
    if (!isOut(c) || typeof c.ev.amount !== "number") return undefined;
    const avg = getPath(c.ev, "customer.avg_monthly_out");
    const base = typeof avg === "number" && avg > 1 ? Math.floor(avg) : 1;
    return Number((BigInt(Math.floor(c.ev.amount)) * 100n) / BigInt(base));
  },
  "counterparty.is_new": (c) => (isTransfer(c) ? getPath(c.ev, "counterparty.first_seen") === null : undefined),
  "counterparty.first_seen_days": (c) => {
    if (!isTransfer(c)) return undefined;
    const fs = getPath(c.ev, "counterparty.first_seen");
    if (typeof fs !== "string") return undefined;
    return dayIndex(dhakaDate(c.ev.ts)) - dayIndex(fs);
  },
  "counterparty.confirmed_fraud": (c) => {
    if (!isTransfer(c)) return undefined;
    const acct = getPath(c.ev, "counterparty.account_id");
    return typeof acct === "string" && c.s.confirmedFraud.has(acct);
  },
  "counterparty.mins_since_beneficiary_add": (c) => {
    if (!isTransfer(c)) return undefined;
    const acct = getPath(c.ev, "counterparty.account_id");
    const cust = getPath(c.ev, "customer.id");
    if (typeof acct !== "string") return undefined;
    const h = c.s.history;
    for (let i = h.length - 1; i >= 0; i--) {
      const e = h[i];
      if (e.type !== "BENEFICIARY_ADD" || e.t > c.t) continue;
      if (getPath(e.ev, "customer.id") !== cust) continue;
      if (getPath(e.ev, "beneficiary.account_id") !== acct) continue;
      return Math.floor((c.t - e.t) / 60000);
    }
    return undefined;
  }
};

export class FactContext {
  private cache = new Map<string, unknown>();

  constructor(
    readonly s: Session,
    readonly ev: Ev,
    readonly t: number,
    readonly balanceBefore: number
  ) {}

  get = (name: string): unknown => {
    if (this.cache.has(name)) return this.cache.get(name);
    const v = this.compute(name);
    this.cache.set(name, v);
    return v;
  };

  private compute(name: string): unknown {
    if (typeof name !== "string") return undefined;
    if (name.startsWith("event.")) {
      const v = getPath(this.ev, name.slice(6));
      return v === null ? undefined : v;
    }
    const b = BUILTINS[name];
    if (b) return b(this);
    const spec = FEATURES.get(name);
    if (spec) return computeFeature(spec, this.s.history, this.ev, this.t);
    return undefined;
  }
}
