import { AGE_BANDS, DECISIONS, ENTRY_MODES, RAILS, REASONS, SEGMENTS, VERDICTS } from "../domain/events";
import {
  Check,
  isArr,
  isBool,
  isDate,
  isInt,
  isNonEmptyStr,
  isNonNegInt,
  isObj,
  isPosInt,
  isStr,
  isTs,
  oneOf
} from "./primitives";

export type Flag = "optional" | "nullable";
export type FieldSpec = [path: string, check: Check, flag?: Flag];

const customer: FieldSpec[] = [
  ["customer", isObj],
  ["customer.id", isStr],
  ["customer.segment", oneOf(SEGMENTS)],
  ["customer.age_band", oneOf(AGE_BANDS)],
  ["customer.account_age_days", isNonNegInt],
  ["customer.last_active_days", isNonNegInt],
  ["customer.avg_monthly_out", isNonNegInt],
  ["customer.home_geo", isStr]
];

const money: FieldSpec[] = [
  ["account_id", isStr],
  ["amount", isPosInt]
];

export const ruleShape: FieldSpec[] = [
  ["version", isStr],
  ["default", isObj],
  ["default.decision", oneOf(DECISIONS)],
  ["default.reason", oneOf(REASONS)],
  ["rules", isArr]
];

export const ruleItemShape: FieldSpec[] = [
  ["id", isStr],
  ["priority", isInt],
  ["enabled", isBool],
  ["text", isStr]
];

export const accountShape: FieldSpec[] = [
  ["account_id", isStr],
  ["customer_id", isStr],
  ["balance", isNonNegInt]
];

export const envelope: FieldSpec[] = [
  ["session_id", isNonEmptyStr],
  ["seq", isPosInt]
];

export const envelopeTimes: FieldSpec[] = [
  ["ts", isTs],
  ["received_at", isTs]
];

export const typeFields: Record<string, FieldSpec[]> = {
  ANALYST_VERDICT: [
    ["ref_seq", isPosInt],
    ["verdict", oneOf(VERDICTS)]
  ],
  BENEFICIARY_ADD: [
    ...customer,
    ["beneficiary", isObj],
    ["beneficiary.account_id", isStr],
    ["beneficiary.bank", isStr],
    ["beneficiary.name", isStr]
  ],
  BILL_PAY: [...customer, ...money, ["biller_category", isStr]],
  CARD_TXN: [
    ...customer,
    ...money,
    ["card_id", isStr],
    ["merchant", isObj],
    ["merchant.id", isStr],
    ["merchant.category", isStr],
    ["merchant.country", isStr],
    ["entry_mode", oneOf(ENTRY_MODES)]
  ],
  DEVICE_CHANGE: [...customer, ["old_device_id", isStr], ["new_device_id", isStr]],
  LOGIN: [...customer, ["device_id", isStr], ["geo", isStr], ["success", isBool]],
  MFS_CASHOUT: [...customer, ...money, ["agent_id", isStr], ["geo", isStr], ["memo", isStr, "optional"]],
  PASSWORD_RESET: [...customer, ["device_id", isStr], ["method", isStr]],
  REMITTANCE_IN: [...customer, ...money, ["source_country", isStr]],
  RULES_UPDATE: [["rules", isObj]],
  SALARY_CREDIT: [...customer, ...money, ["source", isStr]],
  SESSION_END: [],
  SESSION_START: [
    ["config", isObj],
    ["config.night_start", isTs],
    ["config.night_end", isTs],
    ["config.hold_capacity_per_hour", isNonNegInt],
    ["config.gap_timeout_ms", isPosInt],
    ["config.accounts", isArr],
    ["config.rules", isObj]
  ],
  SIM_SWAP: [...customer],
  TRANSFER: [
    ...customer,
    ...money,
    ["rail", oneOf(RAILS)],
    ["device_id", isStr],
    ["geo", isStr],
    ["counterparty", isObj],
    ["counterparty.account_id", isStr],
    ["counterparty.bank", isStr],
    ["counterparty.name", isStr],
    ["counterparty.first_seen", isDate, "nullable"],
    ["memo", isStr, "optional"]
  ]
};
