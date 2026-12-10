import { Condition } from "../types";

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
  return c;
}
