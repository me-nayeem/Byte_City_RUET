import { ALL_KEYWORDS } from "../../facts/keywords";
import { isPlainObject } from "../../util/path";
import { Condition, Leaf, OPS } from "../types";
import { normalizeText, quotedStrings, stripQuoted } from "./text";

const WINDOW_FAMILIES = [
  "f.failed_logins_",
  "f.out_count_",
  "f.out_sum_",
  "f.failed_",
  "f.card_",
  "f.card_cnt_",
  "f.card_count_",
  "f.card_txn_",
  "f.card_max_",
  "f.cash_count_",
  "f.cash_max_",
  "f.cashouts_",
  "f.cp_senders_",
  "f.cust_amt_",
  "f.dev_big_",
  "f.dev_fail_",
  "f.dev_people_",
  "f.devices_",
  "f.out_cnt_",
  "f.out_new_sum_",
  "f.payers_",
  "f.senders_",
  "f.senders_to_cp_",
  "f.small_card_",
  "f.tr_max_",
  "f.agents_",
  "f.bills_"
];

export function sanitizeCondition(x: unknown, depth = 0): Condition | null {
  if (!isPlainObject(x) || depth > 16) return null;
  if ("all" in x) {
    if (!Array.isArray(x.all)) return null;
    const kids = x.all.map((c) => sanitizeCondition(c, depth + 1));
    return kids.some((k) => k === null) ? null : { all: kids as Condition[] };
  }
  if ("any" in x) {
    if (!Array.isArray(x.any)) return null;
    const kids = x.any.map((c) => sanitizeCondition(c, depth + 1));
    return kids.some((k) => k === null) ? null : { any: kids as Condition[] };
  }
  if ("not" in x) {
    const kid = sanitizeCondition(x.not, depth + 1);
    return kid ? { not: kid } : null;
  }
  if (typeof x.fact !== "string" || typeof x.op !== "string" || !OPS.has(x.op)) return null;
  const op = x.op as Leaf["op"];
  let value: unknown = x.value;
  if (op === "is_missing") value = null;
  else if (value === undefined) return null;
  if ((op === "in" || op === "not_in" || op === "contains_any") && !Array.isArray(value)) return null;
  return { fact: x.fact.trim(), op, value };
}

export function leaves(c: Condition, out: Leaf[] = []): Leaf[] {
  if ("all" in c) c.all.forEach((k) => leaves(k, out));
  else if ("any" in c) c.any.forEach((k) => leaves(k, out));
  else if ("not" in c) leaves(c.not, out);
  else out.push(c);
  return out;
}

export function factIsAcceptable(fact: string): boolean {
  if (ALL_KEYWORDS.has(fact)) return true;
  if (fact.startsWith("undefined.")) return true;
  if (fact.startsWith("event.")) return /^event\.[a-z_]+(\.[a-z_]+)*$/.test(fact);
  const m = /^(f\.[a-z_]+?_)(\d+)m$/.exec(fact);
  if (m && WINDOW_FAMILIES.includes(m[1])) return true;
  return false;
}

export function verifyCondition(text: string, cond: Condition): string[] {
  const t = normalizeText(text);
  const quoted = quotedStrings(t);
  const unquoted = stripQuoted(t);
  const textNums = new Set([...unquoted.matchAll(/\d+/g)].map((m) => String(Number(m[0]))));
  const problems: string[] = [];
  const valueNums = new Set<string>();
  const valueStrs: string[] = [];
  const factNums = new Set<string>();
  for (const leaf of leaves(cond)) {
    if (!factIsAcceptable(leaf.fact)) problems.push(`unknown fact name ${leaf.fact}`);
    for (const m of leaf.fact.matchAll(/\d+/g)) factNums.add(String(Number(m[0])));
    if (leaf.fact.startsWith("f.small_card_")) factNums.add("100");
    if (leaf.fact.startsWith("f.dev_big_")) factNums.add("10000");
    const vals = Array.isArray(leaf.value) ? leaf.value : [leaf.value];
    for (const v of vals) {
      if (typeof v === "number") valueNums.add(String(Math.abs(v)));
      else if (typeof v === "string") valueStrs.push(v);
    }
    if (["gt", "gte", "lt", "lte"].includes(leaf.op) && typeof leaf.value !== "number") {
      problems.push(`${leaf.op} on ${leaf.fact} needs a number value`);
    }
    if (leaf.op === "contains_any" && !(leaf.value as unknown[]).every((e) => typeof e === "string")) {
      problems.push(`contains_any on ${leaf.fact} needs strings`);
    }
  }
  for (const n of textNums) {
    if (!valueNums.has(n) && !factNums.has(n) && !valueStrs.some((s) => s.includes(n))) {
      problems.push(`number ${n} from the text is not used`);
    }
  }
  for (const n of valueNums) {
    if (!textNums.has(n) && !quoted.some((q) => q.includes(n))) problems.push(`value ${n} does not appear in the text`);
  }
  for (const q of quoted) {
    if (!valueStrs.includes(q)) problems.push(`quoted string "${q}" is not used exactly as a value`);
  }
  return problems;
}
