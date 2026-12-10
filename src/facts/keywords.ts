import { FEATURES } from "./featureSpecs";

export const BUILTIN_NAMES = [
  "account.balance",
  "txn.hour",
  "txn.geo_is_home",
  "txn.amount_pct_of_monthly_avg",
  "counterparty.is_new",
  "counterparty.first_seen_days",
  "counterparty.confirmed_fraud",
  "counterparty.mins_since_beneficiary_add"
];

export const EVENT_FIELD_NAMES = [
  "event.type",
  "event.amount",
  "event.account_id",
  "event.customer.id",
  "event.customer.segment",
  "event.customer.age_band",
  "event.customer.account_age_days",
  "event.customer.last_active_days",
  "event.customer.avg_monthly_out",
  "event.customer.home_geo",
  "event.geo",
  "event.device_id",
  "event.rail",
  "event.memo",
  "event.counterparty.account_id",
  "event.counterparty.bank",
  "event.counterparty.name",
  "event.counterparty.first_seen",
  "event.agent_id",
  "event.card_id",
  "event.merchant.id",
  "event.merchant.category",
  "event.merchant.country",
  "event.entry_mode",
  "event.biller_category",
  "event.source",
  "event.source_country",
  "event.success",
  "event.old_device_id",
  "event.new_device_id",
  "event.method",
  "event.beneficiary.account_id",
  "event.beneficiary.bank",
  "event.beneficiary.name",
  "event.ref_seq",
  "event.verdict"
];

export const FEATURE_NAMES = [...FEATURES.keys()];

export const ECHO_KEYWORDS: ReadonlySet<string> = new Set([...BUILTIN_NAMES, ...FEATURE_NAMES]);
export const ALL_KEYWORDS: ReadonlySet<string> = new Set([...BUILTIN_NAMES, ...FEATURE_NAMES, ...EVENT_FIELD_NAMES]);

export function isEchoFact(name: string): boolean {
  return ECHO_KEYWORDS.has(name);
}
