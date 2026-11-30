/** A wall clock reading: what a clock in a time zone shows. */
export type WallTime = { year: number; month: number; day: number; hour: number; minute: number; second: number; millisecond: number };

const DAY_MS = 86_400_000;
const MAX_ZONES = 1000;
const OFFSET_TEXT = /^GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/;

const offsetFormats = new Map<string, Intl.DateTimeFormat>();

// The offset name, not the wall parts: Intl writes year 0 as year 1 BC, and its parts drop the milliseconds.
function offsetFormat(timeZone: string): Intl.DateTimeFormat {
  let format = offsetFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset", year: "numeric" });
    if (offsetFormats.size >= MAX_ZONES) offsetFormats.clear();
    offsetFormats.set(timeZone, format);
  }
  return format;
}

/** The offset from UTC in ms of `timeZone` at the instant; throws a `RangeError` for a zone `Intl` rejects. */
function offsetAt(instantMs: number, timeZone: string): number {
  // the column default; its offset is 0 at every instant, so the Intl call is skipped
  if (timeZone === "UTC") return 0;
  const name = offsetFormat(timeZone)
    .formatToParts(instantMs)
    .find((part) => part.type === "timeZoneName")?.value;
  const match = OFFSET_TEXT.exec(name ?? "");
  if (!match) throw new RangeError(`no UTC offset for the time zone ${timeZone}`);
  if (match[1] === undefined) return 0;
  const ms = (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) * 1000;
  return match[1] === "-" ? -ms : ms;
}

/** The wall time as ms since the epoch read as UTC; `setUTCFullYear` keeps the years 0 to 99. */
export function wallMs(wall: WallTime): number {
  const date = new Date(0);
  date.setUTCFullYear(wall.year, wall.month - 1, wall.day);
  date.setUTCHours(wall.hour, wall.minute, wall.second, wall.millisecond);
  return date.getTime();
}

/** The wall time a clock in `timeZone` shows at the instant. */
export function wallPartsOf(instantMs: number, timeZone: string): WallTime {
  const date = new Date(instantMs + offsetAt(instantMs, timeZone));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds(),
  };
}

/**
 * The instant of a wall time in `timeZone`, with the "compatible" rule of Temporal: a wall time that
 * occurs twice (fall back) is the earlier instant; one that a gap skips (spring forward) takes the
 * offset before the gap, so it lands the gap length later. With `prefer`, the instant it replaces, a
 * wall time that occurs twice keeps the offset of `prefer` when one side has it.
 */
export function instantOfWall(wall: WallTime, timeZone: string, prefer?: number): number {
  const local = wallMs(wall);
  const before = offsetAt(local - DAY_MS, timeZone);
  const after = offsetAt(local + DAY_MS, timeZone);
  const earlier = local - Math.max(before, after);
  const later = local - Math.min(before, after);
  const fits = (instant: number) => instant + offsetAt(instant, timeZone) === local;
  if (prefer !== undefined && Number.isFinite(prefer) && fits(later) && offsetAt(prefer, timeZone) === local - later) return later;
  if (fits(earlier)) return earlier;
  if (fits(later)) return later;
  return local - before;
}

/** `n` in decimal digits, zero-padded to `width`. */
export const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The midnight wall time of a day. */
export const midnight = (year: number, month: number, day: number): WallTime => ({ year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 });

/** The year, month, and day numbers of a `yyyy-mm-dd` text. */
export function dayParts(day: string): [year: number, month: number, date: number] {
  const [year = Number.NaN, month = Number.NaN, date = Number.NaN] = day.split("-").map(Number);
  return [year, month, date];
}

/** The UTC midnight of the day `yyyy-mm-dd`. */
export const utcDayMs = (day: string): number => wallMs(midnight(...dayParts(day)));

/** The first instant of the day `yyyy-mm-dd` in `timeZone`; a gap at midnight starts the day at the transition. */
export function startOfDay(day: string, timeZone: string): number {
  return instantOfWall(midnight(...dayParts(day)), timeZone);
}
