import type { FilterOperator, FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { canonicalInstant, dayOfWall, instantMsOf, readDateTimeText } from "./date-time-model";
import { instantOfWall, midnight, startOfDay, utcDayMs, wallPartsOf } from "./zoned-time";

export const isBlank = (value: unknown) => value == null || value === "";

/** The day `yyyy-mm-dd` of the value in the zone; `null` without an instant, outside the years 0000 to 9999 there, or for a zone `Intl` rejects. */
export function dayOf(value: unknown, timeZone: string): string | null {
  const ms = instantMsOf(value);
  if (Number.isNaN(ms) || canonicalInstant(ms) === null) return null;
  try {
    const wall = wallPartsOf(ms, timeZone);
    return wall.year < 0 || wall.year > 9999 ? null : dayOfWall(wall);
  } catch {
    return null;
  }
}

type Bound = { from: number; to: number } | { at: number };

/** A filter bound: a day in the column zone spans its first instant to the next day's, an instant with an offset is exact; `null` for any other text. */
function boundOf(raw: string, timeZone: string): Bound | null {
  const read = readDateTimeText(raw.trim());
  // a bound exact past the millisecond is refused, as the query layer refuses it
  if (read?.kind === "instant") return /\.\d{3}\d*[1-9]/.test(raw) ? null : { at: read.ms };
  if (read?.kind !== "day") return null;
  try {
    // the next day by its parts: the ISO text of 10000-01-01 has a six-digit year
    const next = new Date(utcDayMs(read.day) + 86_400_000);
    return { from: startOfDay(read.day, timeZone), to: instantOfWall(midnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()), timeZone) };
  } catch {
    return null;
  }
}

/** Two days inside the four-digit years, so no zone offset moves an instant past them. */
const SURE_DAY = { from: utcDayMs("0001-01-01"), to: utcDayMs("9999-12-30") };

function zoneReads(timeZone: string): boolean {
  try {
    wallPartsOf(0, timeZone);
    return true;
  } catch {
    return false;
  }
}

type Test = (value: unknown) => boolean;
const ALWAYS: Test = () => true;
const NEVER: Test = () => false;
const blankTest = (negate: boolean): Test => (value) => isBlank(value) !== negate;
const timed = (test: (ms: number) => boolean): Test => (value) => test(instantMsOf(value));

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** The test of an operator without a bound to compare: the blank operators, and an empty operand; `null` for any other filter. */
function operandlessTest(op: FilterOperator, text: string, pair: readonly [string, string], list: readonly string[]): Test | null {
  if (op === "empty" || (op === "equals" && text === "")) return blankTest(false);
  if (op === "notEmpty") return blankTest(true);
  if (op === "notEquals" && text === "") return blankTest(true);
  if ((op === "gt" || op === "gte") && text === "") return NEVER;
  if ((op === "lt" || op === "lte") && text === "") return blankTest(true);
  if (op === "isBetween" && pair[0] === "" && pair[1] === "") return blankTest(true);
  if (op === "isAnyOf" && list.length === 0) return NEVER;
  if (op === "isNoneOf" && list.length === 0) return ALWAYS;
  return null;
}

function equalsTest(negate: boolean, text: string, timeZone: string): Test {
  const bound = boundOf(text, timeZone);
  if (!bound) return negate ? ALWAYS : NEVER;
  if ("at" in bound) return negate ? (value) => isBlank(value) || instantMsOf(value) !== bound.at : timed((t) => t === bound.at);
  return negate ? (value) => isBlank(value) || timed((t) => t < bound.from || t >= bound.to)(value) : timed((t) => t >= bound.from && t < bound.to);
}

function comparisonTest(op: FilterOperator, text: string, timeZone: string): Test {
  const bound = boundOf(text, timeZone);
  if (!bound) return NEVER;
  if ("at" in bound) {
    const at = bound.at;
    return timed(op === "gt" ? (t) => t > at : op === "gte" ? (t) => t >= at : op === "lt" ? (t) => t < at : (t) => t <= at);
  }
  const edge = op === "gt" || op === "lte" ? bound.to : bound.from;
  return op === "gt" || op === "gte" ? timed((t) => t >= edge) : timed((t) => t < edge);
}

function betweenTest(pair: readonly [string, string], timeZone: string): Test {
  const lo = pair[0] === "" ? undefined : boundOf(pair[0], timeZone);
  const hi = pair[1] === "" ? undefined : boundOf(pair[1], timeZone);
  if (lo === null || hi === null) return NEVER;
  if ((lo && "from" in lo) || (hi && "from" in hi)) {
    const low = lo === undefined ? -Infinity : "from" in lo ? lo.from : lo.at;
    const high = hi === undefined ? Infinity : "to" in hi ? hi.to : hi.at;
    return timed((t) => t >= low && t < high);
  }
  const low = lo?.at ?? -Infinity;
  const high = hi?.at ?? Infinity;
  return timed((t) => t >= low && t <= high);
}

function listTest(negate: boolean, list: readonly string[], timeZone: string): Test {
  const spans: { from: number; to: number }[] = [];
  const exact = new Set<number>();
  for (const entry of list) {
    if (entry === "") continue;
    const bound = boundOf(entry, timeZone);
    if (bound && "at" in bound) exact.add(bound.at);
    else if (bound) spans.push(bound);
  }
  const hasBlank = list.includes("");
  // the set list counts a value without a day as a blank, so the set operators do too
  // read the wall day only near the year limits, because it costs one Intl call per row in a named zone
  const zoneOk = zoneReads(timeZone);
  const noDay: Test = (value) => {
    const ms = instantMsOf(value);
    return zoneOk && ms >= SURE_DAY.from && ms < SURE_DAY.to ? false : dayOf(value, timeZone) === null;
  };
  if (!negate) {
    if (spans.length === 0 && exact.size === 0) return hasBlank ? noDay : NEVER;
    const inAny = (t: number) => exact.has(t) || spans.some((span) => t >= span.from && t < span.to);
    return (value) => inAny(instantMsOf(value)) || (hasBlank && noDay(value));
  }
  if (spans.length === 0 && exact.size === 0) return hasBlank ? (value) => !noDay(value) : ALWAYS;
  const outsideAll = (t: number) => !exact.has(t) && spans.every((span) => t < span.from || t >= span.to);
  return (value) => {
    const t = instantMsOf(value);
    if (Number.isNaN(t)) return !hasBlank;
    return outsideAll(t) && !(hasBlank && noDay(value));
  };
}

/** The filter test, rule for rule the `compileDate` of `data-grid-server-query` on a `time` column, so a client and a server filter keep the same rows. */
function compileFilter(filter: FilterSpec, timeZone: string): Test {
  const op = filter.operator;
  const text = textOf(filter.value);
  const pair: [string, string] = Array.isArray(filter.value) ? [textOf(filter.value[0]), textOf(filter.value[1])] : ["", ""];
  const list = Array.isArray(filter.value) ? filter.value.filter((entry): entry is string => typeof entry === "string") : [];
  const operandless = operandlessTest(op, text, pair, list);
  if (operandless) return operandless;
  if (op === "equals" || op === "notEquals") return equalsTest(op === "notEquals", text, timeZone);
  if (op === "gt" || op === "gte" || op === "lt" || op === "lte") return comparisonTest(op, text, timeZone);
  if (op === "isBetween") return betweenTest(pair, timeZone);
  if (op === "isAnyOf" || op === "isNoneOf") return listTest(op === "isNoneOf", list, timeZone);
  return NEVER;
}

const compiled = new WeakMap<FilterSpec, { timeZone: string; test: Test }>();

/** The compiled test of the filter in the zone, cached per filter spec. */
export function filterTest(filter: FilterSpec, timeZone: string): Test {
  const cached = compiled.get(filter);
  if (cached?.timeZone === timeZone) return cached.test;
  const test = compileFilter(filter, timeZone);
  compiled.set(filter, { timeZone, test });
  return test;
}
