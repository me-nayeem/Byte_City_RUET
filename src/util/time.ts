const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const OFFSET_MS = 6 * 3600 * 1000;
const DAY_MS = 86400000;

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= daysInMonth;
}

export function parseTs(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = TS_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (!validYmd(y, mo, d) || h > 23 || mi > 59 || s > 59) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s) - OFFSET_MS;
}

export function isDateString(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function dayIndex(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function dhakaHour(ts: string): number {
  return Number(ts.slice(11, 13));
}

export function dhakaDate(ts: string): string {
  return ts.slice(0, 10);
}

export function hourBucket(ts: string): string {
  return ts.slice(0, 13);
}
