import { Ev } from "../domain/events";
import { CompiledRuleset } from "../rules/types";

export interface StoredResponse {
  status: number;
  body: unknown;
}

export interface Pending {
  fp: string;
  event: Ev;
  promise: Promise<StoredResponse>;
  resolve: (r: StoredResponse) => void;
}

export interface Hold {
  account: string;
  amount: number;
  toAccount: string | null;
  open: boolean;
}

export interface HistoryEntry {
  seq: number;
  type: string;
  t: number;
  ev: Ev;
}

export interface Session {
  id: string;
  next: number;
  buffer: Map<number, Pending>;
  done: Map<number, { fp: string; res: StoredResponse }>;
  givenUp: Set<number>;
  timer: NodeJS.Timeout | null;
  gapMs: number;
  draining: boolean;
  holdCapacity: number;
  balances: Map<string, number>;
  accountCustomer: Map<string, string>;
  frozen: Set<string>;
  holds: Map<number, Hold>;
  holdsPerHour: Map<string, number>;
  confirmedFraud: Set<string>;
  history: HistoryEntry[];
  bySeq: Map<number, HistoryEntry>;
  ruleset: CompiledRuleset;
  rulesPending: Promise<void> | null;
  rulesToken: number;
  touchedAt: number;
  endedAt: number | null;
}
