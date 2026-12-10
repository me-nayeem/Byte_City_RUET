import { Decision } from "../types";
import { normalizeText, stripQuoted, unique } from "./text";

export interface PartialOutcome {
  decision?: Decision;
  reason?: string;
  freeze: boolean;
  stop?: boolean;
}

const REASON_PHRASES: [RegExp, string][] = [
  [/\baccount[\s-]+takeovers?\b/g, "ACCOUNT_TAKEOVER"],
  [/\bmule[\s-]+activit(?:y|ies)\b/g, "MULE_ACTIVITY"],
  [/\bsocial[\s-]+engineering(?:[\s-]+scams?)?\b/g, "SOCIAL_ENGINEERING_SCAM"],
  [/\bcard[\s-]+testing\b/g, "CARD_TESTING"],
  [/\bdormant[\s-]+reactivations?\b/g, "DORMANT_REACTIVATION"],
  [/\bno[\s-]+fraud[\s-]+reason\b/g, "NONE"]
];

export function parseOutcome(text: string): PartialOutcome {
  const t = stripQuoted(normalizeText(text)).toLowerCase();
  const strong = unique(
    [...t.matchAll(/\b(approve|hold|decline)\s+(?:it|this|this one|the payment|the transaction|the event|the transfer)\b/g)].map(
      (m) => m[1]
    )
  );
  let decs = strong;
  if (decs.length !== 1) decs = unique([...t.matchAll(/\b(approve|hold|decline)\b/g)].map((m) => m[1]));
  const decision = decs.length === 1 ? (decs[0].toUpperCase() as Decision) : undefined;
  const reasons = unique(REASON_PHRASES.filter(([re]) => new RegExp(re.source).test(t)).map(([, code]) => code));
  const reason = reasons.length === 1 ? reasons[0] : undefined;
  const freeze = /\bfreez(?:e|es|ing)\s+(?:the|their|this|that|his|her)\s+(?:customer's\s+)?account\b/.test(t);
  const stopTrue = /\b(?:don't|do not|dont|never|not)\s+(?:go on to\s+)?check(?:ing)?\s+any\s+(?:further|more|other|later)\s+rules?\b/.test(t) ||
    /\bno\s+further\s+rules?\s+(?:are|should be|get|is)\s+checked\b/.test(t);
  const stopFalse = /\bkeep\s+checking\s+the\s+rest\b/.test(t);
  const stop = stopTrue && !stopFalse ? true : stopFalse && !stopTrue ? false : undefined;
  return { decision, reason, freeze, stop };
}
