import { FEATURES, FeatureSpec } from "../../facts/featureSpecs";
import { ALL_KEYWORDS } from "../../facts/keywords";
import { Condition } from "../types";

const WINDOWED = /^(f\.[a-z_]+?_)(\d+)m(_inc)?$/;
const filterIds = new Map<unknown, number>();

function signature(s: FeatureSpec): string {
  let f = 0;
  if (s.filter) {
    if (!filterIds.has(s.filter)) filterIds.set(s.filter, filterIds.size + 1);
    f = filterIds.get(s.filter) as number;
  }
  return [s.types.join("|"), s.key, s.agg, s.field ?? "", s.inc ? 1 : 0, f].join("/");
}

const familySigs = new Map<string, Set<string>>();
const twinByWindow = new Map<string, string>();

for (const [name, spec] of FEATURES) {
  const m = WINDOWED.exec(name);
  if (!m || spec.window === undefined) continue;
  const family = m[1] + "*" + (m[3] ?? "");
  const sig = signature(spec);
  const set = familySigs.get(family) ?? new Set<string>();
  set.add(sig);
  familySigs.set(family, set);
  twinByWindow.set(`${sig}#${spec.window}`, name);
}

export function canonicalFact(fact: string): string {
  if (ALL_KEYWORDS.has(fact)) return fact;
  const m = WINDOWED.exec(fact);
  if (!m) return fact;
  const sigs = familySigs.get(m[1] + "*" + (m[3] ?? ""));
  if (!sigs || sigs.size !== 1) return fact;
  const [sig] = [...sigs];
  return twinByWindow.get(`${sig}#${Number(m[2])}`) ?? fact;
}

export function simplifyCondition(c: Condition): Condition {
  if ("all" in c || "any" in c) {
    const isAll = "all" in c;
    const kids = (isAll ? (c as { all: Condition[] }).all : (c as { any: Condition[] }).any).map(simplifyCondition);
    const flat: Condition[] = [];
    for (const k of kids) {
      if (isAll && "all" in k) flat.push(...k.all);
      else if (!isAll && "any" in k) flat.push(...k.any);
      else flat.push(k);
    }
    if (flat.length === 1) return flat[0];
    return isAll ? { all: flat } : { any: flat };
  }
  if ("not" in c) return { not: simplifyCondition(c.not) };
  const fact = canonicalFact(c.fact);
  return fact === c.fact ? c : { ...c, fact };
}
