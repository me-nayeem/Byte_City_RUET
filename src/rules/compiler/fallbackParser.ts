import { Condition, Leaf } from "../types";
import { simplifyCondition } from "./normalize";
import { normalizeText } from "./text";

type Item = string | number | boolean | null;

interface Ctx {
  quotes: string[];
  lists: { items: Item[]; raw: string[] }[];
  kinds: string[][];
}

const KIND_PATTERNS: [RegExp, string][] = [
  [/\btransfers?\b/, "TRANSFER"],
  [/\bmfs cash-?outs?\b|\bcash-?outs?\b/, "MFS_CASHOUT"],
  [/\bcard payments?\b|\bcard transactions?\b/, "CARD_TXN"],
  [/\bbill payments?\b/, "BILL_PAY"],
  [/\blog-?ins?\b|\blogins?\b/, "LOGIN"],
  [/\bsim swaps?\b/, "SIM_SWAP"],
  [/\bdevice changes?\b/, "DEVICE_CHANGE"],
  [/\bpassword resets?\b/, "PASSWORD_RESET"],
  [/\bbeneficiary adds?\b/, "BENEFICIARY_ADD"],
  [/\bsalary credits?\b/, "SALARY_CREDIT"],
  [/\bincoming remittances?\b|\bremittances?\b/, "REMITTANCE_IN"],
  [/\banalyst verdicts?\b/, "ANALYST_VERDICT"]
];

const KIND_WORD =
  "(?:an? )?(?:transfers?|mfs cash-?outs?|card payments?|bill payments?|log-?ins?|sim swaps?|device changes?|password resets?|beneficiary adds?|salary credits?|incoming remittances?)";

const STOP_ITEM =
  "(?!(?:and|or|the|it|its|it's|either|both|this|that|their|a|an|approve|hold|decline|then|if|when|whenever|is|are|was|were|plus|lpr|rpr)\\b)";
const ITEM_Q = "(?:qt\\d+qt|-?\\d+)";
const ITEM_W = `(?:qt\\d+qt|-?\\d+|${STOP_ITEM}[a-z][a-z0-9_+-]*)`;
const CONDITION_LIKE =
  /\bit is not the case\b|\bmissing or null\b|\bor (?:more|less)\b|\b(?:one|none|any) of\b|\bequal to\b|\bequals\b|\bsomething other than\b|\bboth\b.*\band\b|\beither\b.*\bor\b|\ball of\b|\b(?:at least|at most|no more than|no less than|more than|less than|fewer than)\b|\b(?:is|are|was|were|has|have|had|contains?|exceeds?)\b/;

function kindsOf(text: string): string[] {
  const out: string[] = [];
  for (const [re, k] of KIND_PATTERNS) if (re.test(text) && !out.includes(k)) out.push(k);
  return out;
}

function cleanup(s: string): string {
  let x = s.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 6; i++) {
    const before = x;
    x = x.replace(/^[\s,.;:]+|[\s,.;:]+$/g, "").trim();
    x = x.replace(/\s+then$/, "").trim();
    x = x.replace(/^(?:and|also|plus|that|then|so)\s+/, "").trim();
    if (x === before) break;
  }
  return x;
}

function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

function prepare(text: string, ctx: Ctx): string {
  let x = normalizeText(text);
  x = x.replace(/"([^"]*)"/g, (_m, q: string) => {
    ctx.quotes.push(q);
    return ` qt${ctx.quotes.length - 1}qt `;
  });
  x = x.toLowerCase();
  x = x.replace(/,?\s*which is (?:never |always |only )?(?:true|false)(?: for (?:an? |the )?[a-z ]+?)?(?=\s*[);,.]|\s*$)/g, " ");
  x = x.replace(/,?\s*using 1 when (?:the|their|its) (?:monthly )?average is 0\b/g, " ");
  for (let pass = 0; pass < 16 && /\([^()]*\)/.test(x); pass++) {
    x = x.replace(/\(([^()]*)\)/g, (_m, inner: string) => {
      if (CONDITION_LIKE.test(inner) || /\blpr\b/.test(inner)) return ` lpr ${inner} rpr `;
      if (/\b(?:counting|including|excluding)\b/.test(inner)) return ` ${inner} `;
      const ks = kindsOf(inner);
      if (ks.length >= 2) {
        ctx.kinds.push(ks);
        return ` kd${ctx.kinds.length - 1}kd `;
      }
      return " ";
    });
  }
  x = x.replace(/[()]/g, " ");
  const kindList = new RegExp(`${KIND_WORD}(?:\\s*,\\s*${KIND_WORD})*\\s*,?\\s*(?:or|and)\\s+${KIND_WORD}`, "g");
  x = x.replace(kindList, (m) => {
    ctx.kinds.push(kindsOf(m));
    return ` kd${ctx.kinds.length - 1}kd `;
  });
  x = x.replace(/\bor (?:more|greater|higher|above|older|over|later|after|longer)\b/g, "ormore");
  x = x.replace(/\bor (?:less|fewer|lower|below|younger|under|earlier|before|sooner)\b/g, "orless");
  x = x.replace(/\bis missing or null\b|\bis missing\b|\bis null\b/g, "ismissing");
  x = x.replace(/\bon top of (?:both of |all of |all )?(?:those|that|these|this|them)\b,?/g, "plus");
  x = x.replace(/,?\s*(?:as |when )?(?:counted|measured|computed|reckoned|calculated|going|using|by|on|in|per)?\s*(?:on|by|in|using|per|with)?\s*(?:the\s+)?(?:dhaka|local|bangladesh)\s+calendar(?:\s+(?:days?|dates?))?\s*,?/g, " ");
  x = x.replace(/\b(?:one|none|any) of an empty list of (?:values|strings|words|items|elements)(?:,? ignoring case)?/g, (m) => {
    ctx.lists.push({ items: [], raw: [] });
    const head = m.startsWith("none") ? "noneof" : m.startsWith("any") ? "containsany" : "oneof";
    return `${head} ls${ctx.lists.length - 1}ls`;
  });
  x = x.replace(/,\s*((?:and\s+)?(?:not\s+)?(?:counting|including|excluding)\s+(?:this|the current)\b[^,.]*?)\s*,/g, " $1 ");
  const heads = "(one of(?: these)?:?|none of(?: these)?:?|any of these(?:,? ignoring case)?:?|any of(?:,? ignoring case)?:?)";
  const listFor = (item: string) =>
    new RegExp(`\\b${heads}\\s+(${item}(?:\\s*,\\s*${item})*(?:\\s*,?\\s*(?:or|and)\\s+${item})?)`, "g");
  const onList = (_m: string, head: string, body: string) => {
    const raw = body
      .split(/\s*,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const items: Item[] = raw.map((t) => {
      const q = /^qt(\d+)qt$/.exec(t);
      if (q) return ctx.quotes[Number(q[1])];
      if (/^-?\d+$/.test(t)) return Number(t);
      if (t === "true") return true;
      if (t === "false") return false;
      if (t === "null") return null;
      return t;
    });
    ctx.lists.push({ items, raw });
    const h = head.startsWith("none") ? "noneof" : head.startsWith("any") ? "containsany" : "oneof";
    return `${h} ls${ctx.lists.length - 1}ls`;
  };
  x = x.replace(listFor(ITEM_Q), onList);
  x = x.replace(listFor(ITEM_W), onList);
  x = x.replace(/\b(city|district|town|area) or (city|district|town|area)\b/g, "$1_or_$2");
  return x.replace(/\s+/g, " ").trim();
}

function extractCondition(s: string): string {
  let x = s;
  x = x.replace(
    /[,;.]?\s*(?:and\s+)?(?:then\s+)?(?:once (?:that|this|it|the rule) (?:matches|has matched),?\s*)?(?:if (?:that|this|it) matches,?\s*)?(?:don't|do not|dont|never)\s+(?:go on to\s+)?check(?:ing)?\s+any\s+(?:further|more|other|later)\s+rules?/g,
    " . "
  );
  x = x.replace(/[,;.]?\s*(?:and\s+)?(?:then\s+)?(?:after that,?\s*|otherwise,?\s*|either way,?\s*)?keep\s+checking\s+the\s+rest/g, " . ");
  x = x.replace(/[,;]?\s*(?:and\s+)?(?:also\s+)?freez(?:e|es|ing)\s+(?:the|their|this|that|his|her)\s+(?:customer's\s+)?account/g, " ");
  x = x.replace(
    /\s*(?:as\s+(?:an?\s+)?(?:account[\s-]+takeovers?|mule[\s-]+activit(?:y|ies)|social[\s-]+engineering(?:[\s-]+scams?)?|card[\s-]+testing|dormant[\s-]+reactivations?)|with\s+no\s+fraud\s+reason)/g,
    " "
  );
  x = x.replace(/\s+for\s+(?:the\s+)?analysts?(?:'s?)?(?:\s+to\s+review|\s+review|\s+to\s+look\s+at)?/g, " ");
  const decRe = /\b(?:then\s+)?(?:approve|hold|decline)\b(?:\s+(?:it|this one|this|the payment|the transaction|the event|the transfer))?/;
  const m = decRe.exec(x);
  if (!m) return cleanup(x.replace(/^\s*(?:if|when|whenever)\b/, ""));
  const before = cleanup(x.slice(0, m.index).replace(/^\s*(?:if|when|whenever|in case)\b/, ""));
  if (wordCount(before) >= 3) return before;
  let after = x.slice(m.index + m[0].length);
  after = after.replace(/^\s*[,.]?\s*(?:when|if|whenever|in case|as soon as|where|once)\b/, "");
  const sentences = after.split(/\s\.\s|\.\s+(?=[a-z])|\.$/).map(cleanup).filter((t) => wordCount(t) >= 2);
  return sentences.length ? sentences[0] : cleanup(after);
}

function scanSplit(s: string, onSep: (word: string, depth: number) => boolean): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const parts: string[][] = [[]];
  const stack: string[] = [];
  let paren = 0;
  for (const w of words) {
    const bare = w.replace(/[,;:.]+$/, "");
    if (bare === "lpr") {
      paren++;
      parts[parts.length - 1].push(w);
      continue;
    }
    if (bare === "rpr") {
      paren = Math.max(0, paren - 1);
      if (paren > 0 || !onSep(w, stack.length)) {
        parts[parts.length - 1].push(w);
        continue;
      }
      parts[parts.length - 1].push(w.replace(/[,;]+$/, ""));
      parts.push([]);
      continue;
    }
    if (paren > 0) {
      parts[parts.length - 1].push(w);
      continue;
    }
    if (bare === "both") stack.push("and");
    else if (bare === "either") stack.push("or");
    else if ((bare === "and" || bare === "or") && stack.length && stack[stack.length - 1] === bare) {
      stack.pop();
      parts[parts.length - 1].push(w);
      continue;
    }
    if (onSep(w, stack.length)) {
      if (/[,;]$/.test(w)) {
        parts[parts.length - 1].push(w.replace(/[,;]+$/, ""));
        parts.push([]);
      } else {
        parts.push([]);
      }
      continue;
    }
    parts[parts.length - 1].push(w);
  }
  return parts.map((p) => p.join(" ").trim()).filter(Boolean);
}

function listSplit(s: string): { items: string[]; joiner: "and" | "or" } {
  const raw = scanSplit(s, (w, depth) => depth === 0 && /[,;]$/.test(w));
  let joiner: "and" | "or" = "and";
  const items: string[] = [];
  for (const it of raw) {
    if (items.length && /^(?:(?:not\s+)?counting|(?:not\s+)?including|excluding|together with|along with|this one|the current one|both ends)\b/.test(it)) {
      items[items.length - 1] += ", " + it;
      continue;
    }
    if (items.length && /^(?:and|or)\s+(?:counting|including)\s+this\b/.test(it)) {
      items[items.length - 1] += ", " + it;
      continue;
    }
    const m = /^(and|or)\s+(.*)$/.exec(it);
    if (m) {
      if (m[1] === "or") joiner = "or";
      items.push(m[2]);
      continue;
    }
    items.push(it);
  }
  for (let i = items.length - 1; i > 0; i--) {
    if (/^(?:counting|including|together with|along with)\b/.test(items[i])) {
      items[i - 1] += ", " + items[i];
      items.splice(i, 1);
    }
  }
  return { items, joiner };
}

function splitTopWord(s: string, word: "and" | "or"): string[] {
  return scanSplit(s, (w, depth) => depth === 0 && w === word);
}

function unwrap(input: string): string {
  let s = cleanup(input);
  for (let i = 0; i < 16; i++) {
    const words = s.split(" ");
    if (words.length < 2 || words[0] !== "lpr" || words[words.length - 1] !== "rpr") break;
    let depth = 0;
    let wraps = true;
    for (let k = 0; k < words.length; k++) {
      if (words[k] === "lpr") depth++;
      else if (words[k] === "rpr") depth--;
      if (depth === 0 && k < words.length - 1) {
        wraps = false;
        break;
      }
    }
    if (!wraps) break;
    s = cleanup(words.slice(1, -1).join(" "));
  }
  return s;
}

function parseGroup(input: string, ctx: Ctx, depth = 0): Condition {
  let s = unwrap(input.replace(/\b(lpr|rpr)([,;:.])/g, "$1 $2"));
  s = s.replace(/^(?:plus|in addition|additionally|also)\s*,?\s*/, "").trim();
  if (!s || depth > 12) return { any: [] };
  let m = /^it is not the case that\s+(.*)$/.exec(s);
  if (m) return { not: parseGroup(m[1], ctx, depth + 1) };
  if (/^all of an empty list of conditions/.test(s)) return { all: [] };
  if (/^(?:any|one)(?: one)? of an empty list of conditions/.test(s)) return { any: [] };
  m = /^([^:]{0,90}?):\s*(.+)$/.exec(s);
  if (m && !/\blpr\b/.test(m[1]) && /\b(?:things?|these|following|conditions?|all|any|together)\b/.test(m[1])) {
    const head = m[1];
    const { items } = listSplit(m[2]);
    const kids = items.map((it) => parseGroup(it, ctx, depth + 1));
    return /\b(?:any|at least one|one of)\b/.test(head) ? { any: kids } : { all: kids };
  }
  const list = listSplit(s);
  if (list.items.length > 1) {
    const kids = list.items.map((it) => parseGroup(it, ctx, depth + 1));
    return list.joiner === "or" ? { any: kids } : { all: kids };
  }
  m = /^both\s+(.*)$/.exec(s);
  if (m) {
    const parts = splitTopWord(m[1], "and");
    if (parts.length >= 2) return { all: parts.map((p) => parseGroup(p, ctx, depth + 1)) };
  }
  m = /^either\s+(.*)$/.exec(s);
  if (m) {
    const parts = splitTopWord(m[1], "or");
    if (parts.length >= 2) return { any: parts.map((p) => parseGroup(p, ctx, depth + 1)) };
  }
  const ands = splitTopWord(s, "and");
  if (ands.length >= 2) return { all: ands.map((p) => parseGroup(p, ctx, depth + 1)) };
  const ors = splitTopWord(s, "or");
  if (ors.length >= 2) return { any: ors.map((p) => parseGroup(p, ctx, depth + 1)) };
  return parseLeaf(s, ctx);
}

function leafKinds(l: string, ctx: Ctx): string[] {
  const out: string[] = [];
  for (const m of l.matchAll(/kd(\d+)kd/g)) for (const k of ctx.kinds[Number(m[1])] ?? []) if (!out.includes(k)) out.push(k);
  for (const k of kindsOf(l)) if (!out.includes(k)) out.push(k);
  return out;
}

const OUT4 = ["TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY"];

function detectFact(l: string, W: number | undefined, ctx: Ctx): string {
  const has = (re: RegExp) => re.test(l);
  const kinds = leafKinds(l, ctx);
  const isOut4 = OUT4.every((k) => kinds.includes(k)) || has(/\boutgoing\b/);
  const excl = has(/\bnot (?:counting|including)\b|\bexcluding\b|\bwithout counting\b|\bnot (?:included|counted)\b/);
  const incl =
    !excl &&
    (has(/\b(?:including|counting|together with|along with|plus)\s+(?:this|the current)\b/) ||
      has(/\b(?:this|the current) (?:one|event|payment|transfer|transaction) (?:included|counted|too|as well|itself)\b/) ||
      has(/\bthis one (?:included|counts|counted|too)\b/));
  const win = W === undefined ? "" : String(W);
  const minutesLike = has(/\bminutes?\b|\bago\b|\bsince\b/);

  if (has(/\bsim\b/)) return "f.mins_since_sim_swap";
  if (has(/\bpassword\b/)) {
    if (has(/\bmethod\b|\bhow\b|\breset (?:by|via|through|with|using)\b|\bqt\d+qt\b|\bls\d+ls\b/) && !has(/\bago\b|\bsince\b/)) {
      return "f.last_reset_method";
    }
    return "f.mins_since_reset";
  }
  if (has(/\bdevice change|\bchanged (?:their |the |his |her )?(?:device|phone)|\bmoved\b.*\bnew device\b|\bswitched (?:their |the )?device/)) {
    return has(/\bago\b|\bsince\b|\bminutes?\b/) ? "f.mins_since_device_change" : "f.new_device";
  }
  if (has(/\bbeneficiar|\bsaved (?:this|the) payee|\badded (?:this|the) payee/)) return "counterparty.mins_since_beneficiary_add";
  if (has(/\b(?:different|distinct|separate|unique)\b/)) {
    if (has(/\bagents?\b/)) return `f.agents_${win}m`;
    if (has(/\bcustomers?\b|\bpeople\b|\bpersons?\b|\busers?\b/) && has(/\bdevice\b/)) return `f.dev_people_${win}m`;
    if (has(/\bdevices?\b/)) return `f.devices_${win}m`;
    if (W === 15) return "f.senders_15m";
    if (W === 30) return "f.cp_senders_30m";
    if (W === 60) return incl ? "f.senders_to_cp_60m" : "f.payers_60m";
    return `f.senders_${win}m`;
  }
  if (has(/\bfail|\bunsuccessful|\bwrong password/) && has(/\blog\s*-?\s*in|\blogins?\b|\bsign(?:ed)?\s*-?\s*in/)) {
    if (W !== undefined) {
      if (has(/\b(?:same|this|that|the) device\b/)) return `f.dev_fail_${win}m`;
      if (W === 25) return "f.failed_25m";
      return `f.failed_logins_${win}m`;
    }
    return "f.mins_since_fail";
  }
  if (has(/\blog\s*-?\s*in|\blogins?\b|\blogged in\b/) && minutesLike && W === undefined) return "f.mins_since_login";
  if (has(/\b(?:largest|biggest|highest|maximum|max|single largest)\b/) && W !== undefined) {
    if (kinds.includes("CARD_TXN") || has(/\bcard\b/)) return `f.card_max_${win}m`;
    if (kinds.includes("MFS_CASHOUT")) return `f.cash_max_${win}m`;
    return `f.tr_max_${win}m`;
  }
  if (has(/\b(?:total|sum|add(?:s|ed)? up|combined|altogether|in all|together)\b/) && W !== undefined) {
    if (kinds.includes("LOGIN")) return `f.cust_amt_${win}m`;
    if (has(/\bnever (?:been )?paid\b|\bnew payees?\b|\bfirst time\b|\bnot paid\b/)) return `f.out_new_sum_${win}m`;
    if (W === 30 && incl) return "f.out_sum_30m_inc";
    return `f.out_sum_${win}m`;
  }
  if (W !== undefined) {
    if (has(/\bdevice\b/) && has(/\b10000\b/)) return `f.dev_big_${win}m`;
    if (isOut4) return W === 60 ? "f.out_cnt_60m" : `f.out_count_${win}m`;
    if (kinds.includes("CARD_TXN") || has(/\bcard\b/)) {
      if (has(/\b100\b/)) return `f.small_card_${win}m`;
      if (W === 5) return "f.card_cnt_5m";
      if (W === 10) return "f.card_count_10m";
      if (W === 15) return "f.card_txn_15m";
      if (W === 30) return "f.card_30m";
      return `f.card_count_${win}m`;
    }
    if (kinds.includes("BILL_PAY")) return `f.bills_${win}m`;
    if (kinds.includes("MFS_CASHOUT")) {
      if (W === 60) return "f.cash_count_60m";
      if (W === 10) return "f.cashouts_10m";
      return has(/\bcustomer\b/) ? `f.cash_count_${win}m` : `f.cashouts_${win}m`;
    }
    if (kinds.includes("TRANSFER")) return `f.out_count_${win}m`;
  }
  if (isOut4 && minutesLike) return "f.mins_since_out";
  if (has(/\bmemo\b|\bnote\b/)) {
    if (has(/\b(?:last|latest|previous|most recent|earlier|prior)\b/)) {
      return kinds.includes("MFS_CASHOUT") || has(/\bcash/) ? "f.last_out_memo" : "f.last_memo";
    }
    return "event.memo";
  }
  if (has(/\bnew device\b/)) return "event.new_device_id";
  if (has(/\bold device\b|\bprevious device\b/)) return "event.old_device_id";
  if (has(/\bbalance\b|\bcould still spend\b|\bavailable\b/)) return "account.balance";
  if (has(/\bhour\b|\bo'clock\b|\bclock\b/)) return "txn.hour";
  if (has(/\bpercent|%|\bpercentage\b/)) return "txn.amount_pct_of_monthly_avg";
  if (has(/\bfirst (?:paid|sent|seen|saw|used|transacted|payment|transfer|appeared|met)\b|\bfirst (?:\w+ )?(?:paid|sent|seen|saw)\b/) && has(/\bdays?\b/)) return "counterparty.first_seen_days";
  if (has(/\bfraudster|\bconfirmed\b.*\bfraud|\bfraud\b.*\bconfirmed/)) return "counterparty.confirmed_fraud";
  if (
    has(
      /\bnever (?:been )?paid\b|\bnot paid\b.*\bbefore\b|\bnew payee\b|\bpaid before\b|\bpaid (?:this|the) payee before\b|\bfirst time\b|\bpayee is new\b|\bpayee (?:is|was) (?:a )?new\b|\bis (?:a )?new payee\b/
    )
  ) {
    return "counterparty.is_new";
  }
  if (has(/\bhome\b|\busual (?:city|district|place|town|area|location|geo)/) && !has(/qt\d+qt|ls\d+ls/)) return "txn.geo_is_home";
  if (has(/\busual (?:city|district|town|area|location|place|geo)|\bhome (?:city|district|geo|location)/)) return "event.customer.home_geo";
  if (has(/\bsegment\b|\bstudents?\b|\bsalaried\b|\bbusiness(?:es)?\b|\belderly\b|\bexpat\b|\bgeneral customers?\b/)) return "event.customer.segment";
  if (has(/\baged?\b|\bage band\b|\byears? old\b/)) return "event.customer.age_band";
  if (has(/\baccount (?:was )?opened\b|\baccount age\b|\bdays old\b|\bopened\b/)) return "event.customer.account_age_days";
  if (has(/\blast active\b|\binactive\b|\bdormant\b|\blast activity\b|\bsilent\b/)) return "event.customer.last_active_days";
  if (has(/\baverage monthly\b|\bmonthly average\b/)) return "event.customer.avg_monthly_out";
  if (has(/\bmerchant\b|\bsells?\b|\bshop\b/)) {
    if (has(/\bcategor|\bsells?\b|\bkind of\b|\btype of\b/)) return "event.merchant.category";
    if (has(/\bcountry\b/)) return "event.merchant.country";
    return "event.merchant.id";
  }
  if (has(/\bonline\b|\bpoint of sale\b|\bentry mode\b|\bin person\b|\bpos\b/)) return "event.entry_mode";
  if (has(/\bbill\b/)) return "event.biller_category";
  if (has(/\bremittance\b|\babroad\b|\bsource country\b/)) return "event.source_country";
  if (has(/\bsalary\b|\bemployer\b|\bwho paid\b/)) return "event.source";
  if (has(/\bagent\b/)) return "event.agent_id";
  if (has(/\bcard\b/)) return "event.card_id";
  if (has(/\bdevice\b/)) return "event.device_id";
  if (has(/\bpayee|\bcounterparty|\brecipient/)) {
    if (has(/\bbank\b/)) return "event.counterparty.bank";
    if (has(/\bname\b/)) return "event.counterparty.name";
    return "event.counterparty.account_id";
  }
  if (has(/\brail\b|\bsent (?:by|over|via|through)\b|\bnpsb\b|\bbeftn\b|\brtgs\b|\binternal\b/)) return "event.rail";
  if (has(/\bverdict\b/)) return "event.verdict";
  if (has(/\bmethod\b/)) return "event.method";
  if (has(/\bgeo\b|\bcity\b|\bdistrict\b|\bplace\b|\blocation\b|\bmade (?:from|in)\b|\bwhere\b/)) return "event.geo";
  if (has(/\bamount\b|\btaka\b|\bsends?\b|\bsent\b|\bpays?\b|\bpaid\b/)) return "event.amount";
  if (has(/\b(?:it's|it is|this is|the event is|is an?)\b/) && kinds.length) return "event.type";
  if (has(/\bcustomer id\b/)) return "event.customer.id";
  return "undefined.unrecognized";
}

const BOOLEAN_FACTS = new Set(["counterparty.is_new", "counterparty.confirmed_fraud", "txn.geo_is_home", "event.success"]);

function mapEnum(fact: string, word: string): Item {
  const w = word.toLowerCase();
  if (fact === "event.rail") {
    if (/npsb/.test(w)) return "NPSB";
    if (/beftn/.test(w)) return "BEFTN";
    if (/rtgs/.test(w)) return "RTGS";
    if (/internal/.test(w)) return "INTERNAL";
  }
  if (fact === "event.customer.segment") {
    if (/student/.test(w)) return "STUDENT";
    if (/salaried/.test(w)) return "SALARIED";
    if (/business/.test(w)) return "BUSINESS";
    if (/elderly/.test(w)) return "ELDERLY";
    if (/expat/.test(w)) return "EXPAT_FAMILY";
    if (/general/.test(w)) return "GENERAL";
  }
  if (fact === "event.entry_mode") {
    if (/online/.test(w)) return "ONLINE";
    if (/point of sale|\bpos\b|in person/.test(w)) return "POS";
  }
  if (fact === "event.verdict") {
    if (/fraud/.test(w)) return "FRAUD";
    if (/legit/.test(w)) return "LEGIT";
  }
  if (fact === "event.type") {
    const k = kindsOf(w);
    if (k.length) return k[0];
  }
  return word;
}

function ageBand(l: string): string | null {
  if (/\b60\s*\+|\b60 ormore\b|\b60 and (?:over|above|older)\b|\bover 60\b/.test(l)) return "60+";
  const m = /\b(\d{2})\s*(?:-|to|and)\s*(\d{2})\b/.exec(l);
  if (m) return `${m[1]}-${m[2]}`;
  return null;
}

function scalarValue(l: string, fact: string, ctx: Ctx): Item | undefined {
  const named = /\bthe number (-?\d+)\b/.exec(l);
  if (named) return Number(named[1]);
  const q = /qt(\d+)qt/.exec(l);
  if (q) return ctx.quotes[Number(q[1])];
  if (fact === "event.customer.age_band") return ageBand(l) ?? undefined;
  if (["event.rail", "event.customer.segment", "event.entry_mode", "event.verdict", "event.type"].includes(fact)) {
    const v = mapEnum(fact, l);
    if (v !== l) return v;
  }
  if (/\btrue\b/.test(l)) return true;
  if (/\bfalse\b/.test(l)) return false;
  if (/\bnull\b/.test(l)) return null;
  const n = /(-?\d+)/.exec(l);
  if (n) return Number(n[1]);
  if (BOOLEAN_FACTS.has(fact)) {
    if (fact === "counterparty.is_new") {
      if (/\bnever\b|\bnew\b|\bfirst time\b|\bnot\b|\bhasn't\b|\bhaven't\b/.test(l)) return true;
      return false;
    }
    if (fact === "event.success") return !/\bfail|\bunsuccessful|\bdid not\b|\bdidn't\b|\bnot\b/.test(l);
    return !/\bnot\b|\bisn't\b|\bhasn't\b|\bnever\b|\baway\b|\boutside\b|\bother than\b/.test(l);
  }
  return undefined;
}

function parseLeaf(s: string, ctx: Ctx): Condition {
  let l = ` ${s.replace(/\b(?:lpr|rpr)\b/g, " ").replace(/\s+/g, " ").trim()} `;
  let W: number | undefined;
  const wm =
    /\b(?:in|within|during|over|across)\s+the\s+(?:last\s+|past\s+|previous\s+|preceding\s+)?(\d+)\s+minutes?(?:\s+(?:before|leading up to|prior to|ahead of)\s+(?:this|the current)\s+(?:one|event|payment|transaction|transfer|login|card payment|cash-?out))?/.exec(
      l
    ) || /\b(\d+)\s+minutes?\s+(?:before|leading up to|prior to)\s+(?:this|the current)\b(?:\s+(?:one|event|payment|transaction|transfer))?/.exec(l);
  if (wm) {
    W = Number(wm[1]);
    l = l.slice(0, wm.index) + " " + l.slice(wm.index + wm[0].length);
  }
  const fact = detectFact(l, W, ctx);
  if (fact === "f.small_card_10m" || fact.startsWith("f.small_card_")) {
    l = l.replace(/\b(?:of\s+)?(?:at most|no more than|up to)\s+100\b(?:\s+taka)?|\b(?:of\s+)?100\s+taka\s+orless\b|\b100\s+orless\b/, " ");
  }
  if (fact.startsWith("f.dev_big_")) {
    l = l.replace(/\b(?:of\s+)?(?:at least\s+)?10000\b(?:\s+taka)?(?:\s+ormore)?/, " ");
  }
  const leaf = (op: Leaf["op"], value: unknown): Leaf => ({ fact, op, value });
  if (/\bismissing\b/.test(l)) return leaf("is_missing", null);
  const lt = /ls(\d+)ls/.exec(l);
  if (lt) {
    const list = ctx.lists[Number(lt[1])];
    const before = l.slice(0, lt.index);
    const items = list.items.map((it) => (typeof it === "string" && !ctx.quotes.includes(it) ? mapEnum(fact, it) : it));
    if (/\bnoneof\s*$/.test(before)) return leaf("not_in", items);
    if (/\bcontainsany\s*$/.test(before)) return leaf("contains_any", items.filter((x) => typeof x === "string"));
    return leaf("in", items);
  }
  if (fact === "event.customer.age_band") {
    const v = scalarValue(l, fact, ctx);
    if (/\bis not equal to\b|\bis something other than\b|\bis anything other than\b/.test(l)) return leaf("neq", v);
    return leaf("eq", v);
  }
  const num = "(-?\\d+)";
  const tries: [RegExp, Leaf["op"]][] = [
    [new RegExp(`\\b(?:at least|no fewer than|no less than|not less than|a minimum of)\\s+(?:the number\\s+)?${num}`), "gte"],
    [new RegExp(`${num}(?:\\s+[a-z'%-]+){0,4}?\\s+ormore\\b`), "gte"],
    [new RegExp(`\\b(?:no more than|at most|not more than|a maximum of)\\s+(?:the number\\s+)?${num}`), "lte"],
    [new RegExp(`${num}(?:\\s+[a-z'%-]+){0,4}?\\s+orless\\b`), "lte"],
    [new RegExp(`(?<!\\bno\\s)(?<!\\bnot\\s)\\b(?:more|greater|higher|larger|bigger|longer)\\s+than\\s+(?:the number\\s+)?${num}`), "gt"],
    [new RegExp(`(?<!\\bno\\s)(?<!\\bnot\\s)\\b(?:less|fewer|lower|smaller|shorter)\\s+than\\s+(?:the number\\s+)?${num}`), "lt"]
  ];
  for (const [re, op] of tries) {
    const m = re.exec(l);
    if (m) return leaf(op, Number(m[1]));
  }
  const value = scalarValue(l, fact, ctx);
  const neq = /\bis not equal to\b|\bis something other than\b|\bis anything other than\b|\bdoes not equal\b|\bis different from\b/.test(l);
  if (value === undefined) return leaf("eq", true);
  return leaf(neq ? "neq" : "eq", value);
}

export function parseConditionFallback(text: string): Condition {
  const ctx: Ctx = { quotes: [], lists: [], kinds: [] };
  const prepared = prepare(text, ctx);
  const cond = extractCondition(prepared);
  return simplifyCondition(parseGroup(cond, ctx));
}
