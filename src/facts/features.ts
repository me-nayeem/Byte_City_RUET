import { Ev } from "../domain/events";
import { HistoryEntry } from "../session/types";
import { getPath } from "../util/path";
import { FeatureSpec } from "./featureSpecs";

function keyOf(v: unknown): string | null {
  if (typeof v === "string" || typeof v === "boolean") return typeof v + ":" + String(v);
  if (typeof v === "number" && Number.isFinite(v)) return "number:" + String(v);
  return null;
}

function amountOf(ev: Ev): number | null {
  const a = ev.amount;
  return typeof a === "number" && Number.isFinite(a) ? a : null;
}

export function computeFeature(spec: FeatureSpec, history: HistoryEntry[], ev: Ev, t: number): unknown {
  const key = getPath(ev, spec.key);
  const k = keyOf(key);
  if (k === null) return undefined;
  const lo = spec.window === undefined ? -Infinity : t - spec.window * 60000;
  const cands: { t: number; ev: Ev }[] = [];
  for (const h of history) {
    if (!spec.types.includes(h.type)) continue;
    if (h.t < lo || h.t > t) continue;
    if (keyOf(getPath(h.ev, spec.key)) !== k) continue;
    if (spec.filter && !spec.filter(h.ev)) continue;
    cands.push(h);
  }
  if (spec.inc && spec.types.includes(ev.type) && (!spec.filter || spec.filter(ev))) {
    cands.push({ t, ev });
  }
  switch (spec.agg) {
    case "count":
      return cands.length;
    case "distinct": {
      const seen = new Set<string>();
      for (const c of cands) {
        const dk = keyOf(getPath(c.ev, spec.field as string));
        if (dk !== null) seen.add(dk);
      }
      return seen.size;
    }
    case "sum": {
      let total = 0;
      for (const c of cands) {
        const a = amountOf(c.ev);
        if (a !== null) total += a;
      }
      return total;
    }
    case "max": {
      let best: number | undefined;
      for (const c of cands) {
        const a = amountOf(c.ev);
        if (a !== null && (best === undefined || a > best)) best = a;
      }
      return best;
    }
    case "latest": {
      if (cands.length === 0) return undefined;
      const v = getPath(cands[cands.length - 1].ev, spec.field as string);
      return v === null ? undefined : v;
    }
    case "since": {
      if (cands.length === 0) return undefined;
      return Math.floor((t - cands[cands.length - 1].t) / 60000);
    }
  }
}
