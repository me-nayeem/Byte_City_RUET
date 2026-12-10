import { isPlainObject } from "../util/path";
import { isDateString, parseTs } from "../util/time";

export type Check = (v: unknown) => boolean;

export const isStr: Check = (v) => typeof v === "string";
export const isNonEmptyStr: Check = (v) => typeof v === "string" && v.length > 0;
export const isBool: Check = (v) => typeof v === "boolean";
export const isInt: Check = (v) => typeof v === "number" && Number.isSafeInteger(v);
export const isPosInt: Check = (v) => isInt(v) && (v as number) > 0;
export const isNonNegInt: Check = (v) => isInt(v) && (v as number) >= 0;
export const isObj: Check = (v) => isPlainObject(v);
export const isArr: Check = (v) => Array.isArray(v);
export const isTs: Check = (v) => parseTs(v) !== null;
export const isDate: Check = (v) => isDateString(v);
export const oneOf =
  (values: readonly string[]): Check =>
  (v) =>
    typeof v === "string" && values.includes(v);
