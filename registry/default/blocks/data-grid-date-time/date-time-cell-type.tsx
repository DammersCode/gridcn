"use client";

import { CellSpan, type BuiltInFilterOperator, type CellRenderProps, type CellType } from "@/registry/default/blocks/data-grid/data-grid";
import { useOptionalDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DateTimeEditor } from "./date-time-editor";
import { dayOf, filterTest, isBlank } from "./date-time-filter";
import { cachedFormatter, displayDateTime, instantMsOf, parseDateTime, storedText, wallText, warnDateInStringColumn, zoneOf, type DateTimeOptions } from "./date-time-model";
import { utcDayMs } from "./zoned-time";

const DAY_LABEL_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium" };
const MAX_DAY_LABELS = 10_000;
const dayLabels = new Map<string, string>();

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

function DateTimeCell({ value, options }: CellRenderProps<unknown, string | Date | null, DateTimeOptions>) {
  const grid = useOptionalDataGridStoreApi();
  if (process.env.NODE_ENV !== "production" && grid) warnDateInStringColumn(value, options, grid);
  return <CellSpan text={displayDateTime(value, options)} />;
}

const DATE_TIME_OPERATORS: readonly BuiltInFilterOperator[] = ["equals", "notEquals", "gt", "gte", "lt", "lte", "isBetween", "isAnyOf", "isNoneOf", "empty", "notEmpty"];

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The fraction digits past the millisecond without trailing zeros; `""` for a value without them. */
const finerDigits = (value: unknown): string => (typeof value === "string" ? (/:\d{2}\.\d{3}(\d+)/.exec(value)?.[1] ?? "").replace(/0+$/, "") : "");

// the core gives a cell type with this key the grid locale as `options.locale` when the column sets none
const FOLLOWS_GRID_LOCALE: symbol = Symbol.for("gridcn.follows-grid-locale");
// the core keeps a cell on a paste of its own copy text, so digits past the millisecond survive; copy writes the stored text
const KEEPS_OWN_PASTE: symbol = Symbol.for("gridcn.keeps-own-paste");
// data-grid-io imports the stored date of a workbook cell as wall time text, never its formatted text
const READS_STORED_DATE: symbol = Symbol.for("gridcn.reads-stored-date");

/**
 * `dateTime`: an instant stored as the canonical `toISOString` text (`YYYY-MM-DDTHH:mm:ss.sssZ`), as a
 * `Date` under `valueType: "date"`, or `null`, shown and typed as wall time in the column `timeZone`. `toText` (copy, export, fill) writes
 * the stored text; `toSearchText` (quick search, find and replace) writes `yyyy-mm-dd hh:mm` in the
 * zone. `fromText` reads an ISO instant with `Z` or an offset, zone-less wall time in the zone, or a
 * date alone as the start of that day there. A filter day bound is a day in the zone.
 */
export const dateTimeCellType: CellType<unknown, string | Date | null, DateTimeOptions> = {
  [FOLLOWS_GRID_LOCALE]: true,
  [KEEPS_OWN_PASTE]: true,
  [READS_STORED_DATE]: true,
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
  // the instant reads to the millisecond, so the digits past it compare too: a write that changes only them is kept
  isEqual: (a, b) => {
    const aMs = instantMsOf(a);
    const bMs = instantMsOf(b);
    return Number.isNaN(aMs) || Number.isNaN(bMs) ? Object.is(a, b) : aMs === bMs && finerDigits(a) === finerDigits(b);
  },
  compare: (a, b) => {
    if (a == null) return b == null ? 0 : -1;
    if (b == null) return 1;
    const aMs = instantMsOf(a);
    const bMs = instantMsOf(b);
    // a value without an instant sorts after every instant, so the order stays transitive
    if (Number.isNaN(aMs) !== Number.isNaN(bMs)) return Number.isNaN(aMs) ? 1 : -1;
    return aMs - bMs || compareText(storedText(a), storedText(b));
  },
  filter: {
    operators: DATE_TIME_OPERATORS,
    valueInput: "date",
    match: (value, filter, options) => filterTest(filter, zoneOf(options))(value),
    compare: compareText,
    setValues: (value, options) => {
      const day = dayOf(value, zoneOf(options));
      return day === null ? [] : [{ value: day, label: dayLabel(day, options?.locale ?? "en-US") }];
    },
  },
};
