export const EVENT_TYPES = [
  "ANALYST_VERDICT",
  "BENEFICIARY_ADD",
  "BILL_PAY",
  "CARD_TXN",
  "DEVICE_CHANGE",
  "LOGIN",
  "MFS_CASHOUT",
  "PASSWORD_RESET",
  "REMITTANCE_IN",
  "RULES_UPDATE",
  "SALARY_CREDIT",
  "SESSION_END",
  "SESSION_START",
  "SIM_SWAP",
  "TRANSFER"
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_TYPE_SET: ReadonlySet<string> = new Set(EVENT_TYPES);
export const MONEY_IN: ReadonlySet<string> = new Set(["SALARY_CREDIT", "REMITTANCE_IN"]);
export const MONEY_OUT: ReadonlySet<string> = new Set(["TRANSFER", "CARD_TXN", "MFS_CASHOUT", "BILL_PAY"]);

export const RAILS = ["NPSB", "BEFTN", "RTGS", "INTERNAL"];
export const ENTRY_MODES = ["ONLINE", "POS"];
export const VERDICTS = ["FRAUD", "LEGIT"];
export const SEGMENTS = ["STUDENT", "SALARIED", "BUSINESS", "ELDERLY", "EXPAT_FAMILY", "GENERAL"];
export const AGE_BANDS = ["18-25", "26-35", "36-45", "46-59", "60+"];
export const DECISIONS = ["APPROVE", "HOLD", "DECLINE"];
export const REASONS = [
  "ACCOUNT_TAKEOVER",
  "MULE_ACTIVITY",
  "SOCIAL_ENGINEERING_SCAM",
  "CARD_TESTING",
  "DORMANT_REACTIVATION",
  "NONE"
];

export type Ev = Record<string, any>;

export function isMoneyEvent(type: string): boolean {
  return MONEY_IN.has(type) || MONEY_OUT.has(type);
}
