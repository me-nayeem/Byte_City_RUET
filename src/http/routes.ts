import { IncomingMessage, ServerResponse } from "http";
import { MONEY_IN, MONEY_OUT } from "../domain/events";
import { submit } from "../session/sequencer";
import { getSession } from "../session/store";
import { getPath } from "../util/path";
import { validateEvent } from "../validation/validate";
import { ApiError, badRequest } from "./errors";

const MAX_BODY = 2 * 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text)
  });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(badRequest("MALFORMED_JSON"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseJson(text: string): unknown {
  const trimmed = text.replace(/^﻿/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    throw badRequest("MALFORMED_JSON");
  }
}

async function decide(raw: string) {
  const body = parseJson(raw);
  const ev = validateEvent(body);
  if (ev.type !== "SESSION_START") {
    const s = getSession(ev.session_id);
    if (!s) throw badRequest("UNKNOWN_SESSION");
    if (MONEY_IN.has(ev.type) || MONEY_OUT.has(ev.type)) {
      if (!s.balances.has(ev.account_id)) throw badRequest("UNKNOWN_ACCOUNT");
      if (ev.type === "TRANSFER" && ev.rail === "INTERNAL") {
        const to = getPath(ev, "counterparty.account_id");
        if (typeof to !== "string" || !s.balances.has(to)) throw badRequest("UNKNOWN_ACCOUNT");
      }
    }
  }
  return submit(ev);
}

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = (req.url || "/").split("?")[0].replace(/\/+$/, "") || "/";
  try {
    if (url === "/health" && (req.method === "GET" || req.method === "HEAD")) {
      send(res, 200, { status: "ok" });
      return;
    }
    if (url === "/" && req.method === "GET") {
      send(res, 200, { status: "ok", service: "night-watch" });
      return;
    }
    if (url === "/decide" && req.method === "POST") {
      const raw = await readBody(req);
      const out = await decide(raw);
      send(res, out.status, out.body);
      return;
    }
    send(res, 404, { error: "NOT_FOUND" });
  } catch (err) {
    if (err instanceof ApiError) {
      send(res, err.status, { error: err.code });
      return;
    }
    console.error("[http] unexpected error:", err);
    send(res, 500, { error: "INTERNAL" });
  }
}
