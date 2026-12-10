import { isPlainObject } from "../util/path";
import { Condition, Leaf } from "./types";

export type FactLookup = (name: string) => unknown;

function scalarType(v: unknown): "string" | "number" | "boolean" | null {
  if (typeof v === "string") return "string";
  if (typeof v === "number" && Number.isFinite(v)) return "number";
  if (typeof v === "boolean") return "boolean";
  return null;
}

function sameScalar(a: unknown, b: unknown): boolean {
  const ta = scalarType(a);
  return ta !== null && ta === scalarType(b) && a === b;
}

function norm(s: string): string {
  return s.normalize("NFC").toLowerCase();
}

export function evalLeaf(leaf: Leaf, lookup: FactLookup): boolean {
  const v = lookup(leaf.fact);
  const missing = v === undefined || v === null;
  if (leaf.op === "is_missing") return missing;
  if (missing) return false;
  const value = leaf.value;
  switch (leaf.op) {
    case "eq":
      return sameScalar(v, value);
    case "neq": {
      const tv = scalarType(v);
      if (tv === null || tv !== scalarType(value)) return false;
      return v !== value;
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (scalarType(v) !== "number" || scalarType(value) !== "number") return false;
      const a = v as number;
      const b = value as number;
      if (leaf.op === "gt") return a > b;
      if (leaf.op === "gte") return a >= b;
      if (leaf.op === "lt") return a < b;
      return a <= b;
    }
    case "in":
      if (!Array.isArray(value) || scalarType(v) === null) return false;
      return value.some((e) => sameScalar(v, e));
    case "not_in":
      if (!Array.isArray(value) || scalarType(v) === null) return false;
      return !value.some((e) => sameScalar(v, e));
    case "contains_any": {
      if (typeof v !== "string" || !Array.isArray(value)) return false;
      const hay = norm(v);
      return value.some((e) => typeof e === "string" && hay.includes(norm(e)));
    }
    default:
      return false;
  }
}

export function evalCondition(c: Condition, lookup: FactLookup): boolean {
  if (!isPlainObject(c)) return false;
  if ("all" in c) return Array.isArray(c.all) && c.all.every((x) => evalCondition(x, lookup));
  if ("any" in c) return Array.isArray(c.any) && c.any.some((x) => evalCondition(x, lookup));
  if ("not" in c) return !evalCondition(c.not, lookup);
  if ("fact" in c && "op" in c) return evalLeaf(c as Leaf, lookup);
  return false;
}

export function collectFacts(c: Condition, out: string[]): void {
  if (!isPlainObject(c)) return;
  if ("all" in c && Array.isArray(c.all)) c.all.forEach((x) => collectFacts(x, out));
  else if ("any" in c && Array.isArray(c.any)) c.any.forEach((x) => collectFacts(x, out));
  else if ("not" in c) collectFacts(c.not, out);
  else if ("fact" in c && typeof c.fact === "string" && !out.includes(c.fact)) out.push(c.fact);
}
