import { Ev, MONEY_IN, MONEY_OUT } from "../domain/events";
import { FactContext } from "../facts/context";
import { startRulesCompile } from "../rules/compileSession";
import { runRules } from "../rules/ruleset";
import { Decision } from "../rules/types";
import { HistoryEntry, Session, StoredResponse } from "../session/types";
import { getPath } from "../util/path";
import { hourBucket, parseTs } from "../util/time";
import { ackBody, DecisionBody, explain } from "./response";

function balanceOf(s: Session, acct: string): number {
  return s.balances.get(acct) ?? 0;
}

function credit(s: Session, acct: string, amount: number): void {
  s.balances.set(acct, balanceOf(s, acct) + amount);
}

function moneyIn(s: Session, ev: Ev): DecisionBody {
  credit(s, ev.account_id, ev.amount);
  return {
    decision: "APPROVE",
    reason_codes: ["NONE"],
    matched_rules: [],
    actions: [],
    balance_after: balanceOf(s, ev.account_id),
    explanation: `APPROVE: incoming ${ev.type} of ${ev.amount} credited to ${ev.account_id}; rules are not evaluated for money coming in.`
  };
}

function systemDecline(s: Session, ev: Ev, code: string, why: string): DecisionBody {
  return {
    decision: "DECLINE",
    reason_codes: [code],
    matched_rules: [],
    actions: [],
    balance_after: balanceOf(s, ev.account_id),
    explanation: `DECLINE (${code}): ${why}.`
  };
}

function moneyOut(s: Session, ev: Ev, t: number): DecisionBody {
  const acct: string = ev.account_id;
  const amount: number = ev.amount;
  const available = balanceOf(s, acct);
  if (s.frozen.has(acct)) return systemDecline(s, ev, "ACCOUNT_FROZEN", `account ${acct} is frozen`);
  if (available < amount) {
    return systemDecline(s, ev, "INSUFFICIENT_FUNDS", `available balance ${available} is lower than amount ${amount}`);
  }
  const ctx = new FactContext(s, ev, t, available);
  const rs = s.ruleset;
  const facts: Record<string, unknown> = {};
  for (const name of rs.factNames) {
    const v = ctx.get(name);
    facts[name] = v === undefined ? null : v;
  }
  const result = runRules(rs, ctx.get);
  let decision: Decision = result.decision;
  let reasons = result.reasons;
  let note: string | undefined;
  const bucket = hourBucket(ev.ts);
  if (decision === "HOLD") {
    const used = s.holdsPerHour.get(bucket) ?? 0;
    if (used >= s.holdCapacity) {
      decision = "APPROVE";
      reasons = ["HOLD_CAPACITY_EXCEEDED"];
      note = `by ${result.matched.join(", ") || "default rule"}, but hold capacity for hour ${bucket.slice(11)} is used up, so`;
    }
  }
  const actions: DecisionBody["actions"] = [];
  if (decision === "DECLINE" && result.freeze) {
    actions.push({ type: "FREEZE", account_id: acct });
    s.frozen.add(acct);
  }
  const internalTo =
    ev.type === "TRANSFER" && ev.rail === "INTERNAL" ? (getPath(ev, "counterparty.account_id") as string) : null;
  if (decision === "APPROVE") {
    credit(s, acct, -amount);
    if (internalTo && s.balances.has(internalTo)) credit(s, internalTo, amount);
  } else if (decision === "HOLD") {
    credit(s, acct, -amount);
    s.holds.set(ev.seq, { account: acct, amount, toAccount: internalTo, open: true });
    s.holdsPerHour.set(bucket, (s.holdsPerHour.get(bucket) ?? 0) + 1);
  }
  const explanation = note
    ? `${decision} ${note} approved (${reasons.join(", ")}).`
    : explain(decision, reasons, result.matched, facts);
  return {
    decision,
    reason_codes: reasons,
    matched_rules: result.matched,
    actions,
    balance_after: balanceOf(s, acct),
    facts,
    explanation
  };
}

function applyVerdict(s: Session, ev: Ev): void {
  const ref: number = ev.ref_seq;
  if (ref >= ev.seq) return;
  const hold = s.holds.get(ref);
  if (hold && hold.open) {
    hold.open = false;
    if (ev.verdict === "FRAUD") credit(s, hold.account, hold.amount);
    else if (ev.verdict === "LEGIT" && hold.toAccount && s.balances.has(hold.toAccount)) {
      credit(s, hold.toAccount, hold.amount);
    }
  }
  if (ev.verdict === "FRAUD") {
    const target = s.bySeq.get(ref);
    if (target && target.type === "TRANSFER") {
      const payee = getPath(target.ev, "counterparty.account_id");
      if (typeof payee === "string") s.confirmedFraud.add(payee);
    }
  }
}

export function processEvent(s: Session, ev: Ev): StoredResponse {
  const t = parseTs(ev.ts) as number;
  let body: DecisionBody;
  if (MONEY_IN.has(ev.type)) body = moneyIn(s, ev);
  else if (MONEY_OUT.has(ev.type)) body = moneyOut(s, ev, t);
  else {
    body = ackBody();
    if (ev.type === "RULES_UPDATE") startRulesCompile(s, ev.rules, false);
    else if (ev.type === "ANALYST_VERDICT") applyVerdict(s, ev);
    else if (ev.type === "SESSION_END") s.endedAt = Date.now();
  }
  const entry: HistoryEntry = { seq: ev.seq, type: ev.type, t, ev };
  s.history.push(entry);
  s.bySeq.set(ev.seq, entry);
  return { status: 200, body };
}
