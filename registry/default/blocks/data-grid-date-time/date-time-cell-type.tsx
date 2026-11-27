"use client";

import { CellSpan, type BuiltInFilterOperator, type CellRenderProps, type CellType, type FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { isDev } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DateTimeEditor } from "./date-time-editor";
import { canonicalInstant, dayOfWall, instantMsOf, parseDateTime, readDateTimeText, storedText, wallText, zoneOf, type DateTimeOptions } from "./date-time-model";
import { startOfDay, wallMs, wallPartsOf } from "./zoned-time";

const DEFAULT_DISPLAY_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
const MAX_FORMATTERS = 1000;
const MAX_WARNINGS = 100;

const formatKeys = new WeakMap<object, string>();
const formatters = new Map<string, Intl.DateTimeFormat | null>();
const warned = new Set<string>();

function formatKeyOf(format: Intl.DateTimeFormatOptions): string {
  let key = formatKeys.get(format);
  if (key === undefined) {
    try {
      key = JSON.stringify(format);
    } catch {
      key = "";
    }
    formatKeys.set(format, key);
  }
  return key;
}

/** One formatter per locale, zone, and format content; `null` when `Intl` rejects them, with one development warning per key. */
function cachedFormatter(locale: string, timeZone: string, format: Intl.DateTimeFormatOptions): Intl.DateTimeFormat | null {
  const key = `${locale}|${timeZone}|${formatKeyOf(format)}`;
  const cached = formatters.get(key);
  if (cached !== undefined) return cached;
  if (formatters.size >= MAX_FORMATTERS) formatters.clear();
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat(locale, { ...format, timeZone });
  } catch (error) {
    if (isDev() && warned.size < MAX_WARNINGS && !warned.has(key)) {
      warned.add(key);
      console.warn(`[data-grid-date-time] invalid timeZone, locale, or displayFormat, showing the ISO text: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  formatters.set(key, formatter);
  return formatter;
}

function displayDateTime(value: unknown, options: DateTimeOptions | undefined): string {
  const ms = instantMsOf(value);
  if (Number.isNaN(ms)) return storedText(value);
  const formatter = cachedFormatter(options?.locale ?? "en-US", zoneOf(options), options?.displayFormat ?? DEFAULT_DISPLAY_FORMAT);
  return formatter ? formatter.format(ms) : storedText(value);
}

const DAY_LABEL_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium" };
const MAX_DAY_LABELS = 10_000;
const dayLabels = new Map<string, string>();

/** The UTC midnight of the day `yyyy-mm-dd`. */
function utcDayMs(day: string): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return wallMs({ year, month, day: date, hour: 0, minute: 0, second: 0, millisecond: 0 });
}

/** The day `yyyy-mm-dd` in the medium date style of the locale; the day text when `Intl` rejects the locale. */
function dayLabel(day: string, locale: string): string {
  const key = `${locale}|${day}`;
  let label = dayLabels.get(key);
  if (label === undefined) {
    const formatter = cachedFormatter(locale, "UTC", DAY_LABEL_FORMAT);
    label = formatter ? formatter.format(utcDayMs(day)) : day;
    if (dayLabels.size >= MAX_DAY_LABELS) dayLabels.clear();
    dayLabels.set(key, label);
  }
  return label;
}

function DateTimeCell({ value, options }: CellRenderProps<unknown, string | null, DateTimeOptions>) {
  return <CellSpan text={displayDateTime(value, options)} />;
}

const isBlank = (value: unknown) => value == null || value === "";

type Bound = { from: number; to: number } | { at: number };

/** A filter bound: a day in the column zone spans its first instant to the next day's, an instant with an offset is exact; `null` for any other text. */
function boundOf(raw: string, timeZone: string): Bound | null {
  const read = readDateTimeText(raw.trim());
  if (read?.kind === "instant") return { at: read.ms };
  if (read?.kind !== "day") return null;
  try {
    const from = startOfDay(read.day, timeZone);
    const next = new Date(utcDayMs(read.day) + 86_400_000).toISOString().slice(0, 10);
    return { from, to: startOfDay(next, timeZone) };
  } catch {
    return null;
  }
}

type Test = (value: unknown) => boolean;
const ALWAYS: Test = () => true;
const NEVER: Test = () => false;
const blankTest = (negate: boolean): Test => (value) => isBlank(value) !== negate;
const timed = (test: (ms: number) => boolean): Test => (value) => test(instantMsOf(value));

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** The filter test, rule for rule the `compileDate` of `data-grid-server-query` on a `time` column, so a client and a server filter keep the same rows. */
function compileFilter(filter: FilterSpec, timeZone: string): Test {
  const op = filter.operator;
  const text = textOf(filter.value);
  const pair = Array.isArray(filter.value) ? [textOf(filter.value[0]), textOf(filter.value[1])] : ["", ""];
  const list = Array.isArray(filter.value) ? filter.value.filter((entry): entry is string => typeof entry === "string") : [];
  if (op === "empty" || (op === "equals" && text === "")) return blankTest(false);
  if (op === "notEmpty") return blankTest(true);
  if (op === "notEquals" && text === "") return blankTest(true);
  if ((op === "gt" || op === "gte") && text === "") return NEVER;
  if ((op === "lt" || op === "lte") && text === "") return blankTest(true);
  if (op === "isBetween" && pair[0] === "" && pair[1] === "") return blankTest(true);
  if (op === "isAnyOf" && list.length === 0) return NEVER;
  if (op === "isNoneOf" && list.length === 0) return ALWAYS;

  if (op === "equals" || op === "notEquals") {
    const bound = boundOf(text, timeZone);
    if (!bound) return op === "equals" ? NEVER : ALWAYS;
    if ("at" in bound) return op === "equals" ? timed((t) => t === bound.at) : (value) => isBlank(value) || instantMsOf(value) !== bound.at;
    return op === "equals" ? timed((t) => t >= bound.from && t < bound.to) : (value) => isBlank(value) || timed((t) => t < bound.from || t >= bound.to)(value);
  }
  if (op === "gt" || op === "gte" || op === "lt" || op === "lte") {
    const bound = boundOf(text, timeZone);
    if (!bound) return NEVER;
    if ("at" in bound) {
      const at = bound.at;
      return timed(op === "gt" ? (t) => t > at : op === "gte" ? (t) => t >= at : op === "lt" ? (t) => t < at : (t) => t <= at);
    }
    const edge = op === "gt" || op === "lte" ? bound.to : bound.from;
    return op === "gt" || op === "gte" ? timed((t) => t >= edge) : timed((t) => t < edge);
  }
  if (op === "isBetween") {
    const lo = pair[0] === "" ? undefined : boundOf(pair[0]!, timeZone);
    const hi = pair[1] === "" ? undefined : boundOf(pair[1]!, timeZone);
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
  if (op !== "isAnyOf" && op !== "isNoneOf") return NEVER;
  const spans: { from: number; to: number }[] = [];
  const exact = new Set<number>();
  for (const entry of list) {
    if (entry === "") continue;
    const bound = boundOf(entry, timeZone);
    if (bound && "at" in bound) exact.add(bound.at);
    else if (bound) spans.push(bound);
  }
  const hasBlank = list.includes("");
  const inAny = (t: number) => exact.has(t) || spans.some((span) => t >= span.from && t < span.to);
  if (op === "isAnyOf") {
    if (spans.length === 0 && exact.size === 0) return hasBlank ? blankTest(false) : NEVER;
    return (value) => (hasBlank && isBlank(value)) || inAny(instantMsOf(value));
  }
  if (spans.length === 0 && exact.size === 0) return hasBlank ? blankTest(true) : ALWAYS;
  const outsideAll = (t: number) => !exact.has(t) && spans.every((span) => t < span.from || t >= span.to);
  return (value) => (isBlank(value) ? !hasBlank : outsideAll(instantMsOf(value)));
}

const compiled = new WeakMap<FilterSpec, { timeZone: string; test: Test }>();

function filterTest(filter: FilterSpec, timeZone: string): Test {
  const cached = compiled.get(filter);
  if (cached?.timeZone === timeZone) return cached.test;
  const test = compileFilter(filter, timeZone);
  compiled.set(filter, { timeZone, test });
  return test;
}

const DATE_TIME_OPERATORS: readonly BuiltInFilterOperator[] = ["equals", "notEquals", "gt", "gte", "lt", "lte", "isBetween", "isAnyOf", "isNoneOf", "empty", "notEmpty"];

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `dateTime`: an instant stored as the canonical `toISOString` text (`YYYY-MM-DDTHH:mm:ss.sssZ`) or
 * `null`, shown and typed as wall time in the column `timeZone`. `toText` (copy, export, fill) writes
 * the stored text; `toSearchText` (quick search, find and replace) writes `yyyy-mm-dd hh:mm` in the
 * zone. `fromText` reads an ISO instant with `Z` or an offset, zone-less wall time in the zone, or a
 * date alone as the start of that day there. A filter day bound is a day in the zone.
 */
export const dateTimeCellType: CellType<unknown, string | null, DateTimeOptions> = {
  Cell: DateTimeCell,
  Editor: DateTimeEditor,
  numeric: true,
  align: "end",
  toText: (value) => storedText(value),
  toDisplayText: (value, options) => displayDateTime(value, options),
  toSearchText: (value, options) => wallText(value, options),
  fromText: (text, options) => parseDateTime(text, options),
  clearValue: () => null,
  isEmpty: isBlank,
  compare: (a, b) => {
    if (a == null) return b == null ? 0 : -1;
    if (b == null) return 1;
    return compareText(storedText(a), storedText(b));
  },
  filter: {
    operators: DATE_TIME_OPERATORS,
    valueInput: "date",
    match: (value, filter, options) => filterTest(filter, zoneOf(options as DateTimeOptions | undefined))(value),
    compare: compareText,
    setValues: (value, options) => {
      const ms = instantMsOf(value);
      if (Number.isNaN(ms) || canonicalInstant(ms) === null) return [];
      const columnOptions = options as DateTimeOptions | undefined;
      try {
        const day = dayOfWall(wallPartsOf(ms, zoneOf(columnOptions)));
        return [{ value: day, label: dayLabel(day, columnOptions?.locale ?? "en-US") }];
      } catch {
        return [];
      }
    },
  },
};
