import "./env";
import { AddressInfo } from "net";
import { createServer, Server } from "http";
import { handle } from "../src/http/routes";



export const CUSTOMER = {
  id: "C-1",
  segment: "SALARIED",
  age_band: "26-35",
  avg_monthly_out: 30000,
  home_geo: "Rajshahi",
  account_age_days: 1460,
  last_active_days: 1
};

export const CUSTOMER2 = { ...CUSTOMER, id: "C-2" };

export function ts(hhmm: string, day = "2026-12-10"): string {
  return `${day}T${hhmm}:00+06:00`;
}

export function ev(session: string, seq: number, type: string, at: string, extra: Record<string, unknown> = {}) {
  return { session_id: session, seq, type, ts: at, received_at: at, ...extra };
}

export function transfer(session: string, seq: number, at: string, amount: number, extra: Record<string, unknown> = {}) {
  return ev(session, seq, "TRANSFER", at, {
    customer: CUSTOMER,
    account_id: "A-1",
    rail: "NPSB",
    device_id: "D-1",
    geo: "Dhaka",
    counterparty: { account_id: "X-1", bank: "Eastern Bank", name: "Payee", first_seen: "2026-01-01" },
    amount,
    ...extra
  });
}

export function start(session: string, rules: unknown[] = [], extraCfg: Record<string, unknown> = {}) {
  return ev(session, 1, "SESSION_START", ts("22:00"), {
    config: {
      night_start: ts("22:00"),
      night_end: ts("04:00", "2026-12-11"),
      hold_capacity_per_hour: 5,
      gap_timeout_ms: 300,
      accounts: [
        { account_id: "A-1", customer_id: "C-1", balance: 100000 },
        { account_id: "A-2", customer_id: "C-2", balance: 5000 }
      ],
      rules: { version: "T-1", default: { decision: "APPROVE", reason: "NONE" }, rules },
      ...extraCfg
    }
  });
}

let server: Server | null = null;
let base = "";

export async function startServer(): Promise<string> {
  if (server) return base;
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return base;
}

export async function stopServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((r) => server!.close(() => r()));
  server = null;
}

export async function post(body: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${base}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body)
  });
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text) };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
