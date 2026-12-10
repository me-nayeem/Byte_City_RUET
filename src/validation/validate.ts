import { EVENT_TYPE_SET, Ev } from "../domain/events";
import { badRequest } from "../http/errors";
import { getPath, isPlainObject } from "../util/path";
import { parseTs } from "../util/time";
import { accountShape, envelope, envelopeTimes, FieldSpec, ruleItemShape, ruleShape, typeFields } from "./schemas";

function checkFields(root: unknown, specs: FieldSpec[]): void {
  for (const [path, check, flag] of specs) {
    const v = getPath(root, path);
    if (v === undefined) {
      if (flag === "optional") continue;
      throw badRequest("MISSING_FIELD");
    }
    if (v === null) {
      if (flag === "optional" || flag === "nullable") continue;
      throw badRequest("MISSING_FIELD");
    }
    if (!check(v)) throw badRequest("INVALID_FIELD");
  }
}

function checkRuleset(rules: unknown): void {
  checkFields(rules, ruleShape);
  const list = (rules as Ev).rules as unknown[];
  const ids = new Set<string>();
  for (const r of list) {
    if (!isPlainObject(r)) throw badRequest("INVALID_FIELD");
    checkFields(r, ruleItemShape);
    const id = r.id as string;
    if (ids.has(id)) throw badRequest("INVALID_FIELD");
    ids.add(id);
  }
}

function checkAccounts(accounts: unknown[]): void {
  const ids = new Set<string>();
  for (const a of accounts) {
    if (!isPlainObject(a)) throw badRequest("INVALID_FIELD");
    checkFields(a, accountShape);
    const id = a.account_id as string;
    if (ids.has(id)) throw badRequest("INVALID_FIELD");
    ids.add(id);
  }
}

export function validateEvent(body: unknown): Ev {
  if (!isPlainObject(body)) throw badRequest("MALFORMED_JSON");
  checkFields(body, envelope);
  const type = body.type;
  if (type === undefined || type === null) throw badRequest("MISSING_FIELD");
  if (typeof type !== "string" || !EVENT_TYPE_SET.has(type)) throw badRequest("UNKNOWN_TYPE");
  checkFields(body, envelopeTimes);
  const ts = parseTs(body.ts) as number;
  const received = parseTs(body.received_at) as number;
  if (received < ts) throw badRequest("INVALID_FIELD");
  checkFields(body, typeFields[type]);
  if (type === "SESSION_START") {
    const cfg = body.config as Ev;
    if (parseTs(cfg.night_end)! < parseTs(cfg.night_start)!) throw badRequest("INVALID_FIELD");
    checkAccounts(cfg.accounts as unknown[]);
    checkRuleset(cfg.rules);
  }
  if (type === "RULES_UPDATE") checkRuleset(body.rules);
  return body as Ev;
}
