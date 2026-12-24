import { toSafeText, UnparseableTextError, type DataGridDateTimeLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { dayParts, instantOfWall, midnight, pad, startOfDay, wallMs, wallPartsOf, type WallTime } from "./zoned-time";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The labels of the `dateTime` cell type. */
export type DateTimeLabels = DataGridDateTimeLabels;

/** Column `options` of the `dateTime` cell type. */
export type DateTimeOptions = {
  /** IANA zone or fixed offset the cell shows and reads wall time in. Default `"UTC"`, the default of the `data-grid-server-query` `timeZone`, so the server and the browser read a day the same way. */
  timeZone?: string | undefined;
  /** Default `{ dateStyle: "medium", timeStyle: "short" }`; `timeZone` is always the column's. Pass a new object to change it. */
  displayFormat?: Intl.DateTimeFormatOptions | undefined;
  /** The earliest text the cell accepts, read as typed text is: zone-less text is wall time in `timeZone`. Typed, pasted, filled, and imported text before it is refused, and the editor calendar disables earlier days. A bound that does not read is ignored. Read once per options object. */
  min?: string | undefined;
  /** The last text the cell accepts, in the same form as `min`; a date alone keeps that whole day. */
  max?: string | undefined;
  /** Language of `displayFormat`. Default: the grid `locale`, which defaults to `"en-US"`. */
  locale?: string | undefined;
  labels?: { [K in keyof DateTimeLabels]?: DateTimeLabels[K] | undefined } | undefined;
  /** What the editor, paste, fill, import, and replace write: `"string"` writes the canonical ISO text, `"date"` writes a `Date`. Default `"string"`. */
  valueType?: "string" | "date" | undefined;
};

export const DEFAULT_LABELS: DateTimeLabels = {
  placeholder: "yyyy-mm-dd hh:mm",
  invalid: "Not a valid date and time",
};

const MAX_TEXT = 40;
// The instant grammar of data-grid-server-query, with the zone optional and the time optional.
const DATE_TIME_TEXT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[-+]\d{2}(?::?\d{2})?)?)?$/i;

/** What a text names: a day, an instant (a zone or offset is part of it), or a wall time without a zone. */
export type DateTimeText = { kind: "day"; day: string } | { kind: "instant"; ms: number } | { kind: "wall"; wall: WallTime };

function isRealDay(year: number, month: number, day: number): boolean {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Reads `yyyy-mm-dd`, `yyyy-mm-dd hh:mm[:ss[.fffffffff]]`, and the same with `Z` or an offset, such as PostgreSQL text; digits past the millisecond are cut off. `null` for any other text or a part out of range. */
export function readDateTimeText(text: string): DateTimeText | null {
  if (text.length > MAX_TEXT) return null;
  const match = DATE_TIME_TEXT.exec(text);
  if (!match) return null;
  const [, yearText = "", monthText = "", dayText = "", hour, minute, second = "00", fraction = "", zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (!isRealDay(year, month, day)) return null;
  if (hour === undefined) return { kind: "day", day: `${yearText}-${monthText}-${dayText}` };
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  const wall: WallTime = { year, month, day, hour: Number(hour), minute: Number(minute), second: Number(second), millisecond: Number(fraction.padEnd(3, "0").slice(0, 3)) };
  if (zone === undefined) return { kind: "wall", wall };
  if (zone.toUpperCase() === "Z") return { kind: "instant", ms: wallMs(wall) };
  const digits = zone.slice(1).replace(":", "");
  const offsetHours = Number(digits.slice(0, 2));
  const offsetMinutes = Number(digits.slice(2) || "0");
  if (offsetHours > 23 || offsetMinutes > 59) return null;
  const offset = (offsetHours * 60 + offsetMinutes) * 60_000;
  return { kind: "instant", ms: wallMs(wall) - (zone.startsWith("-") ? -offset : offset) };
}

export const zoneOf = (options: DateTimeOptions | undefined): string => options?.timeZone ?? "UTC";

const MIN_INSTANT = Date.parse("0000-01-01T00:00:00.000Z");
const MAX_INSTANT = Date.parse("9999-12-31T23:59:59.999Z");

/** True for an instant inside the years 0000 to 9999; false for `NaN`. */
export const hasIsoYear = (ms: number): boolean => ms >= MIN_INSTANT && ms <= MAX_INSTANT;

/** The canonical `toISOString` text of the instant, or `null` outside the years 0000 to 9999. */
export function canonicalInstant(ms: number): string | null {
  return hasIsoYear(ms) ? new Date(ms).toISOString() : null;
}

// a real day in the `toISOString` form; February 29 needs the year, so it takes the general reader
const CANONICAL_TEXT = /^\d{4}-(?:(?:0[1-9]|1[0-2])-(?:0[1-9]|1\d|2[0-8])|(?:0[13-9]|1[0-2])-(?:29|30)|(?:0[13578]|1[02])-31)T(?:[01]\d|2[0-3])(?::[0-5]\d){2}\.\d{3}Z$/;

const twoDigits = (text: string, at: number) => text.charCodeAt(at) * 10 + text.charCodeAt(at + 1) - 528;

/** The instant of a {@link CANONICAL_TEXT} match in plain arithmetic: a sort reads two texts per comparison. */
function canonicalMs(text: string): number {
  const month = twoDigits(text, 5);
  // the year starts in March, so the leap day ends it
  const year = twoDigits(text, 0) * 100 + twoDigits(text, 2) - (month < 3 ? 1 : 0);
  const leapDays = Math.floor(year / 4) - Math.floor(year / 100) + Math.floor(year / 400);
  const days = 365 * year + leapDays + Math.floor((153 * ((month + 9) % 12) + 2) / 5) + twoDigits(text, 8) - 719_469;
  const seconds = ((days * 24 + twoDigits(text, 11)) * 60 + twoDigits(text, 14)) * 60 + twoDigits(text, 17);
  return seconds * 1000 + twoDigits(text, 20) * 10 + text.charCodeAt(22) - 48;
}

/** The instant a stored value holds in ms, `NaN` for a value that holds none. */
export function instantMsOf(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== "string") return Number.NaN;
  if (value.length === 24 && CANONICAL_TEXT.test(value)) return canonicalMs(value);
  const read = readDateTimeText(value);
  return read?.kind === "instant" ? read.ms : Number.NaN;
}

/** The stored text: the string as it is, a `Date` as its ISO text. */
export function storedText(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  return toSafeText(value);
}

export const dayOfWall = (wall: WallTime) => `${pad(wall.year, 4)}-${pad(wall.month)}-${pad(wall.day)}`;

/** The wall time in the column zone as `yyyy-mm-dd hh:mm`, plus `:ss` and `.sss` when they are not zero; the stored text for a value without an instant or a zone `Intl` rejects. */
export function wallText(value: unknown, options: DateTimeOptions | undefined): string {
  const ms = instantMsOf(value);
  if (Number.isNaN(ms)) return storedText(value);
  let wall: WallTime;
  try {
    wall = wallPartsOf(ms, zoneOf(options));
  } catch {
    return storedText(value);
  }
  // a wall year outside 0000 to 9999 has no yyyy text that reads back
  if (wall.year < 0 || wall.year > 9999) return storedText(value);
  const seconds = wall.second !== 0 || wall.millisecond !== 0 ? `:${pad(wall.second)}` : "";
  const fraction = wall.millisecond !== 0 ? `.${pad(wall.millisecond, 3)}` : "";
  return `${dayOfWall(wall)} ${pad(wall.hour)}:${pad(wall.minute)}${seconds}${fraction}`;
}

function boundMs(bound: string | undefined, options: DateTimeOptions | undefined, isMax: boolean): number | null {
  if (bound === undefined) return null;
  try {
    const read = readDateTimeText(bound.trim());
    // a date-only max keeps the whole day, as the max of a date column does
    if (isMax && read?.kind === "day") {
      const [year, month, day] = dayParts(read.day);
      return instantOfWall(midnight(year, month, day + 1), zoneOf(options)) - 1;
    }
    const ms = instantMsOf(parseDateTime(bound, { ...options, min: undefined, max: undefined, valueType: "string" }));
    return Number.isNaN(ms) ? null : ms;
  } catch {
    return null;
  }
}

const boundsCache = new WeakMap<DateTimeOptions, { min: number | null; max: number | null }>();

/** The instants of `min` and `max`, `null` for one that is unset or does not read; read once per options object. */
export function boundsOf(options: DateTimeOptions | undefined): { min: number | null; max: number | null } {
  if (options === undefined) return { min: null, max: null };
  let bounds = boundsCache.get(options);
  if (bounds === undefined) {
    bounds = { min: boundMs(options.min, options, false), max: boundMs(options.max, options, true) };
    boundsCache.set(options, bounds);
  }
  return bounds;
}

/** Parses typed, pasted, filled, and imported text to the canonical instant, a `Date` under `valueType: "date"`: zone-less text is wall time in the column zone, a date alone is the start of that day there. A wall time that occurs twice is the earlier instant, or the side with the offset of `prefer`. */
export function parseDateTime(text: string, options: DateTimeOptions | undefined, prefer?: number): string | Date | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const read = readDateTimeText(trimmed);
  if (!read) throw new UnparseableTextError("not a date and time");
  let ms: number;
  try {
    ms = read.kind === "instant" ? read.ms : read.kind === "day" ? startOfDay(read.day, zoneOf(options)) : instantOfWall(read.wall, zoneOf(options), prefer);
  } catch {
    // a column without values never displays one, so the refusal raises the once-only warning
    cachedFormatter(options?.locale ?? "en-US", zoneOf(options), options?.displayFormat ?? DEFAULT_DISPLAY_FORMAT);
    throw new UnparseableTextError("unknown time zone");
  }
  const canonical = canonicalInstant(ms);
  if (canonical === null) throw new UnparseableTextError("outside the years 0000 to 9999");
  const { min, max } = boundsOf(options);
  if (ms < (min ?? -Infinity) || ms > (max ?? Infinity)) throw new UnparseableTextError("outside min and max");
  return options?.valueType === "date" ? new Date(ms) : canonical;
}

const DEFAULT_DISPLAY_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
const MAX_FORMATTERS = 1000;
const MAX_WARNINGS = 100;

const formatKeys = new WeakMap<object, string>();
const formatters = new Map<string, Intl.DateTimeFormat | null>();
const warned = new Set<string>();
const warnedDateGrids = new WeakSet<object>();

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
export function cachedFormatter(locale: string, timeZone: string, format: Intl.DateTimeFormatOptions): Intl.DateTimeFormat | null {
  const key = `${locale}|${timeZone}|${formatKeyOf(format)}`;
  const cached = formatters.get(key);
  if (cached !== undefined) return cached;
  if (formatters.size >= MAX_FORMATTERS) formatters.clear();
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat(locale, { ...format, timeZone });
  } catch (error) {
    if (process.env.NODE_ENV !== "production" && warned.size < MAX_WARNINGS && !warned.has(key)) {
      warned.add(key);
      console.warn(`[data-grid-date-time] invalid timeZone, locale, or displayFormat, showing the ISO text: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  formatters.set(key, formatter);
  return formatter;
}

/** In development, warns once per grid when a column without `valueType: "date"` holds a `Date`. */
export function warnDateInStringColumn(value: unknown, options: DateTimeOptions | undefined, grid: object): void {
  if (process.env.NODE_ENV === "production" || !(value instanceof Date) || options?.valueType === "date" || warnedDateGrids.has(grid)) return;
  warnedDateGrids.add(grid);
  console.warn('[data-grid-date-time] a dateTime column holds a Date, but its edits, pastes, and fills write ISO text; set valueType: "date" in the column options to keep Date values');
}

/** The shown text: the instant in the column zone, locale, and `displayFormat`; the stored text for a value without an instant or options `Intl` rejects. */
export function displayDateTime(value: unknown, options: DateTimeOptions | undefined): string {
  const ms = instantMsOf(value);
  if (Number.isNaN(ms)) return storedText(value);
  const formatter = cachedFormatter(options?.locale ?? "en-US", zoneOf(options), options?.displayFormat ?? DEFAULT_DISPLAY_FORMAT);
  return formatter ? formatter.format(ms) : storedText(value);
}
