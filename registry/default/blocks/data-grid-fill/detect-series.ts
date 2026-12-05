import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";

/** Extrapolates a detected series to any index; `null` for a non-series (falls back to tiling). */
export type SeriesDescriptor = {
  extrapolate(index: number): string;
};

const NUMERIC_RE = /^-?\d+(\.\d+)?$/;
const PADDED_INT_RE = /^\d+$/;
const EPSILON = 1e-9;
const YEAR_FIRST_DATE_PREFIX_RE = /[0-9]{4}([-/.])[0-9]{1,2}\1$/;
const TIME_PREFIX_RE = /[0-9]:$/;
const ISO_DATE_TIME_PREFIX_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt ][0-9]{2}:[0-9:.]*(?:[+-][0-9:]*)?$/;
/** Longest digit run a double holds exactly; longer ids would extrapolate to wrong digits, so they tile. */
const MAX_EXACT_DIGITS = 15;

/** Tile fallback for an index whose extrapolated number left the safe integer range. */
function tile(values: readonly string[], index: number): string {
  return at(values, ((index % values.length) + values.length) % values.length);
}

function exceedsExactDigits(value: string): boolean {
  return value.replace(/\D/g, "").length > MAX_EXACT_DIGITS;
}

/**
 * Splits `value` into the maximal trailing digit run plus everything before/after it, by a linear
 * scan — a capture regex backtracks quadratically on a long digit run before a trailing digit.
 * `null` when `value` has no digit run.
 */
function splitPrefixNumber(value: string): { prefix: string; digits: string; suffix: string } | null {
  let suffixStart = value.length;
  while (suffixStart > 0 && !/\d/.test(value.charAt(suffixStart - 1))) suffixStart--;
  let digitsStart = suffixStart;
  while (digitsStart > 0 && /\d/.test(value.charAt(digitsStart - 1))) digitsStart--;
  if (digitsStart === suffixStart) return null;
  return {
    prefix: value.slice(0, digitsStart),
    digits: value.slice(digitsStart, suffixStart),
    suffix: value.slice(suffixStart),
  };
}

function decimalPlaces(value: string): number {
  const dotIndex = value.indexOf(".");
  return dotIndex === -1 ? 0 : value.length - dotIndex - 1;
}

/** The first number and the common step of `numbers`, or `null` when it has under 2 numbers or a step differs. */
function arithmeticRun(numbers: readonly number[], sameStep: (step: number, delta: number) => boolean): { first: number; delta: number } | null {
  const [first, second, ...rest] = numbers;
  if (first === undefined || second === undefined) return null;
  const delta = second - first;
  let previous = second;
  for (const n of rest) {
    if (!sameStep(n - previous, delta)) return null;
    previous = n;
  }
  return { first, delta };
}

function detectArithmetic(values: readonly string[]): SeriesDescriptor | null {
  // callers only reach here via detectSeries, which requires values.length >= 2
  if (values.length < 2) return null;
  const trimmed = values.map((v) => v.trim());
  if (!trimmed.every((v) => NUMERIC_RE.test(v)) || trimmed.some(exceedsExactDigits)) return null;
  const run = arithmeticRun(
    trimmed.map((v) => Number(v)),
    (step, delta) => !(Math.abs(step - delta) > EPSILON),
  );
  if (!run) return null;
  const { first, delta } = run;
  const precision = trimmed.reduce((max, v) => Math.max(max, decimalPlaces(v)), 0);
  return {
    extrapolate: (index: number) => {
      const formatted = (first + delta * index).toFixed(precision);
      return exceedsExactDigits(formatted) ? tile(values, index) : formatted;
    },
  };
}

function detectPaddedNumeric(values: readonly string[]): SeriesDescriptor | null {
  if (values.length < 2) return null;
  const trimmed = values.map((v) => v.trim());
  if (!trimmed.every((v) => PADDED_INT_RE.test(v)) || trimmed.some(exceedsExactDigits)) return null;
  if (!trimmed.some((v) => v.length > 1 && v.startsWith("0"))) return null;
  const width = at(trimmed, 0).length;
  if (!trimmed.every((v) => v.length === width)) return null;
  const run = arithmeticRun(
    trimmed.map((v) => Number(v)),
    (step, delta) => step === delta,
  );
  if (!run) return null;
  const { first, delta } = run;
  return {
    extrapolate: (index: number) => {
      const n = first + delta * index;
      if (!Number.isSafeInteger(n)) return tile(values, index);
      const sign = n < 0 ? "-" : "";
      const digits = String(Math.abs(n)).padStart(width, "0");
      return sign + digits;
    },
  };
}

function detectPrefixNumber(values: readonly string[]): SeriesDescriptor | null {
  if (values.length < 2) return null;
  const parsed: { prefix: string; digits: string; suffix: string }[] = [];
  for (const v of values) {
    const split = splitPrefixNumber(v.trim());
    if (split === null) return null;
    parsed.push(split);
  }
  const { prefix, suffix } = at(parsed, 0);
  if (!parsed.every((p) => p.prefix === prefix && p.suffix === suffix)) return null;
  if (parsed.some((p) => p.digits.length > MAX_EXACT_DIGITS)) return null;
  // the trailing run of a year-first date is its day, and that of a time its minutes or seconds, so counting passes their end
  if (parsed.every((p) => p.digits.length <= 2 && YEAR_FIRST_DATE_PREFIX_RE.test(p.prefix.slice(-8)))) return null;
  if (parsed.every((p) => p.digits.length === 2 && TIME_PREFIX_RE.test(p.prefix))) return null;
  // the trailing run of a date-time is its seconds, fraction, or offset, so counting it rolls over into wrong instants
  if (parsed.every((p) => ISO_DATE_TIME_PREFIX_RE.test(p.prefix))) return null;

  const numStrings = parsed.map((p) => p.digits);
  const width = at(numStrings, 0).length;
  const uniformWidth = numStrings.every((n) => n.length === width) && numStrings.some((n) => n.startsWith("0"));

  const run = arithmeticRun(
    numStrings.map((n) => Number(n)),
    (step, delta) => step === delta,
  );
  if (!run) return null;
  const { first, delta } = run;
  return {
    extrapolate: (index: number) => {
      const n = first + delta * index;
      if (!Number.isSafeInteger(n)) return tile(values, index);
      const digits = uniformWidth && n >= 0 ? String(n).padStart(width, "0") : String(n);
      return prefix + digits + suffix;
    },
  };
}

/**
 * Detects a fillable series in `values` (source cells along the fill axis, in
 * source order): arithmetic progressions, zero-padded numeric strings (pad
 * width preserved), or shared-prefix/suffix + arithmetic numeric part
 * ("Item 1", "Item 2"); a year-first date such as `2024/01/31` is no series, because its day would pass the end of the month, and a time such as `10:59` or an ISO date-time is none either. Requires at least 2 values with a consistent delta;
 * returns `null` when no pattern applies (caller falls back to tiling).
 */
export function detectSeries(values: readonly string[]): SeriesDescriptor | null {
  if (values.length < 2) return null;
  // padded numerics ("001") also match plain arithmetic, so check padding first or the leading zero is lost
  return detectPaddedNumeric(values) ?? detectArithmetic(values) ?? detectPrefixNumber(values);
}
