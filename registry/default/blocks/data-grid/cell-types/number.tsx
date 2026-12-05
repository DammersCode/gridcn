import { toSafeText } from "./safe-text";
import { UnparseableTextError } from "./safe-from-text";
import type { KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import type { CellEditorProps, CellRenderProps, CellType, GridCellTypes } from "../types";
import { CellSpan } from "./cell-span";
import { COMPARISON_FILTER_OPERATORS, SET_FILTER_OPERATORS, TEXT_FILTER_OPERATORS } from "./capabilities";
import { CELL_INPUT_CLASS, useCellEditorDraft } from "../interaction/use-cell-editor";
import { cn } from "@/lib/utils";
import { isComposingKey } from "../interaction/is-composing-key";
import { displayText } from "./display-text";
import { createFormatterCache, formatKey } from "./formatter-cache";
import { compareNumbers } from "../sort-filter/builtin-compare";

type NumberOptions = GridCellTypes["number"]["options"];

const IMPLIED_NUMBER_FORMAT: Intl.NumberFormatOptions = {};

/** The column's format; a locale alone implies the default grouped format. */
const columnFormat = (options?: NumberOptions): Intl.NumberFormatOptions | undefined => options?.format ?? (options?.locale ? IMPLIED_NUMBER_FORMAT : undefined);

const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

const COMMA_GROUPS = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const DOT_GROUPS_COMMA_DECIMAL = /^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/;
const SINGLE_GROUP_AMBIGUOUS = /^[+-]?\d{1,3},\d{3}$/;

/** Reads a pasted number to the text `Number()` parses; throws for text that could mean two numbers or none. */
function normalizeNumberText(text: string): string {
  const trimmed = text.trim();
  if (SINGLE_GROUP_AMBIGUOUS.test(trimmed)) throw new UnparseableTextError(`"${trimmed}" is ambiguous`);
  if (COMMA_GROUPS.test(trimmed)) return trimmed.replaceAll(",", "");
  if (DOT_GROUPS_COMMA_DECIMAL.test(trimmed)) return trimmed.replaceAll(".", "").replace(",", ".");
  return trimmed.replace(",", ".");
}

/** Clamps a parsed number into the column's configured min/max, if any. */
function clampNumber(value: number, options?: NumberOptions): number {
  let clamped = value;
  if (options?.min !== undefined) clamped = Math.max(clamped, options.min);
  if (options?.max !== undefined) clamped = Math.min(clamped, options.max);
  return clamped;
}

/** Moves the decimal point by `places` through the exponent, so `1.005` shifts to exactly `100.5`. */
function shiftDecimal(value: number, places: number): number {
  const [mantissa = "0", exponent = "0"] = String(value).split("e");
  return Number(`${mantissa}e${Number(exponent) + places}`);
}

/** Rounds to the column's configured decimal precision, if any; never returns `-0`. */
function roundToDecimals(value: number, options?: NumberOptions): number {
  if (options?.decimals === undefined || !Number.isFinite(value)) return value;
  const rounded = shiftDecimal(Math.round(shiftDecimal(value, options.decimals)), -options.decimals);
  return rounded === 0 ? 0 : rounded;
}

/** Count of fractional digits in a finite number's shortest decimal form. */
function decimalPlaces(value: number): number {
  const [mantissa = "", exponent = "0"] = String(value).split("e");
  const fraction = mantissa.split(".")[1]?.length ?? 0;
  return Math.min(100, Math.max(0, fraction - Number(exponent)));
}

/** Pulls a bound into the column's decimals, keeping a bound that already sits on that grid. */
function boundToDecimals(bound: number, decimals: number, inward: (n: number) => number): number {
  const rounded = Math.round(bound * 10 ** decimals) / 10 ** decimals;
  if (rounded === bound) return rounded;
  return inward(bound * 10 ** decimals) / 10 ** decimals;
}

/** Clamps into min/max, pulling each bound inward to the column's decimals so the result never exceeds it. */
function clampToDecimals(value: number, options: NumberOptions, decimals: number): number {
  let clamped = value;
  if (options?.min !== undefined) clamped = Math.max(clamped, boundToDecimals(options.min, decimals, Math.ceil));
  if (options?.max !== undefined) clamped = Math.min(clamped, boundToDecimals(options.max, decimals, Math.floor));
  return clamped;
}

const cachedNumberFormatter = createFormatterCache<Intl.NumberFormat>("invalid number format options, showing the raw value");

// Skips the key build per cell: a scan of 200,000 cells spends more time on the key than on `format`.
const lastFormatterOf = new WeakMap<Intl.NumberFormatOptions, { locale: string; decimals: number | undefined; formatter: Intl.NumberFormat | null }>();

/** The formatter for the options, or `null` when they are invalid. A re-created literal with equal content reuses one formatter. */
function getNumberFormatter(format: Intl.NumberFormatOptions, locale: string, decimals: number | undefined): Intl.NumberFormat | null {
  const last = lastFormatterOf.get(format);
  if (last !== undefined && last.locale === locale && last.decimals === decimals) return last.formatter;
  const formatter = buildNumberFormatter(format, locale, decimals);
  lastFormatterOf.set(format, { locale, decimals, formatter });
  return formatter;
}

const formatterOf = (format: Intl.NumberFormatOptions, options?: NumberOptions) => getNumberFormatter(format, options?.locale ?? "en-US", options?.decimals);

function buildNumberFormatter(format: Intl.NumberFormatOptions, locale: string, decimals: number | undefined): Intl.NumberFormat | null {
  return cachedNumberFormatter(`${locale}|${decimals ?? ""}|${formatKey(format)}`, () => {
    // decimals fills in fraction digits the format left open (0.25 under style:"percent" + decimals:2 renders 25.00%)
    const effective =
      decimals !== undefined && format.minimumFractionDigits === undefined && format.maximumFractionDigits === undefined
        ? { ...format, minimumFractionDigits: decimals, maximumFractionDigits: decimals }
        : format;
    return new Intl.NumberFormat(locale, effective);
  });
}

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/;

// Intl formats a decimal string exactly since ES2023; an older engine keeps the raw text.
const formatsDecimalText = (() => {
  try {
    return new Intl.NumberFormat("en-US").format("9007199254740993") === "9,007,199,254,740,993";
  } catch {
    return false;
  }
})();

const MAX_DECIMAL_TEXT = 1024;

const isDecimalText = (value: unknown): value is Intl.StringNumericLiteral => formatsDecimalText && typeof value === "string" && value.length <= MAX_DECIMAL_TEXT && DECIMAL_TEXT.test(value);

/** Rounds a decimal string like {@link roundToDecimals}: half up, no `-0`. A string within `decimals` stays as it is. */
function roundDecimalText(text: Intl.StringNumericLiteral, decimals: number): string {
  const dot = text.indexOf(".");
  if (dot === -1 || text.length - dot - 1 <= decimals) return NEGATIVE_ZERO.test(text) ? "0" : text;
  const formatter = exactFormatter(decimals);
  return formatter ? formatter.format(text) : text;
}

const NEGATIVE_ZERO = /^-0(?:\.0+)?$/;

const exactFormatters = new Map<number, Intl.NumberFormat | null>();

function exactFormatter(decimals: number): Intl.NumberFormat | null {
  let formatter = exactFormatters.get(decimals);
  if (formatter === undefined) {
    formatter = cachedNumberFormatter(`exact|${decimals}`, () => new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: decimals, roundingMode: "halfCeil", signDisplay: "negative" }));
    exactFormatters.set(decimals, formatter);
  }
  return formatter;
}

const MAX_AFFIXED_TEXT = 64;

type ColumnAffixes = { symbol: string | null; code: string | null; percent: string | null; group: string | null; decimal: string; number: RegExp };

type AffixKind = "currency" | "percent";

const affixesOf = new WeakMap<Intl.NumberFormat, ColumnAffixes>();

const BIDI_MARKS = /[\u200e\u200f\u061c]/g;

/** Drops the bidi marks Intl writes around signs and affixes in he, ar, and fa; a mark between the first and the last digit stays, so that text is refused. */
function dropOuterBidiMarks(text: string): string {
  const first = text.search(/\d/);
  if (first === -1) return text.replace(BIDI_MARKS, "");
  let last = text.length - 1;
  while (last > first && !/\d/.test(text.charAt(last))) last--;
  return text.slice(0, first).replace(BIDI_MARKS, "") + text.slice(first, last + 1) + text.slice(last + 1).replace(BIDI_MARKS, "");
}

const normalizeSpacesAndMinus = (text: string) => dropOuterBidiMarks(text).replace(/[\u00a0\u202f]/g, " ").replaceAll("\u2212", "-");

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function columnAffixes(formatter: Intl.NumberFormat, format: Intl.NumberFormatOptions): ColumnAffixes {
  const cached = affixesOf.get(formatter);
  if (cached) return cached;
  const parts = formatter.formatToParts(-1234567.891);
  const part = (type: Intl.NumberFormatPartTypes) => {
    const value = parts.find((p) => p.type === type)?.value;
    return value === undefined ? null : normalizeSpacesAndMinus(value);
  };
  const { locale, numberingSystem } = formatter.resolvedOptions();
  // a format without fraction digits (percent, JPY) emits no decimal part; the locale's plain one stands in
  const decimal = part("decimal") ?? normalizeSpacesAndMinus(cachedNumberFormatter(`decimal|${locale}|${numberingSystem}`, () => new Intl.NumberFormat(locale, { numberingSystem }))?.formatToParts(0.5).find((p) => p.type === "decimal")?.value ?? ".");
  const group = part("group");
  const code = format.style === "currency" && typeof format.currency === "string" ? format.currency.toUpperCase() : null;
  const digits = `(?:${group ? `[1-9]\\d{0,2}(?:${escapeRegExp(group)}\\d{3})+|` : ""}\\d+)`;
  const affixes: ColumnAffixes = {
    symbol: part("currency")?.trim() || null,
    code,
    percent: part("percentSign")?.trim() || null,
    group,
    decimal,
    number: new RegExp(`^${digits}(?:${escapeRegExp(decimal)}\\d+)?$`),
  };
  affixesOf.set(formatter, affixes);
  return affixes;
}

/** Parses text in the separators of the column's locale format, bare or with the column's own currency or percent affix; `null` for bare text in another shape or a column without format. */
function parseLocaleNumber(text: string, options?: NumberOptions): number | null {
  const format = columnFormat(options);
  if (!format || text.length > MAX_AFFIXED_TEXT) return null;
  const formatter = formatterOf(format, options);
  if (!formatter) return null;
  const affixes = columnAffixes(formatter, format);
  let rest = normalizeSpacesAndMinus(text).trim();
  let sign = "";
  const takeSign = () => {
    if (sign === "" && (rest.startsWith("-") || rest.startsWith("+"))) {
      sign = rest.charAt(0);
      rest = rest.slice(1);
    }
  };
  /** Strips one affix of a kind other than `taken` at the start or the end, and names its kind. */
  const takeAffix = (atEnd: boolean, taken: AffixKind | null): AffixKind | null => {
    const edge = (length: number) => (atEnd ? rest.slice(rest.length - length) : rest.slice(0, length));
    const strip = (length: number) => {
      rest = atEnd ? rest.slice(0, rest.length - length).trimEnd() : rest.slice(length).trimStart();
    };
    if (taken !== "currency") {
      if (affixes.symbol && edge(affixes.symbol.length) === affixes.symbol) {
        strip(affixes.symbol.length);
        return "currency";
      }
      if (affixes.code && edge(affixes.code.length).toUpperCase() === affixes.code) {
        strip(affixes.code.length);
        return "currency";
      }
    }
    if (taken !== "percent" && affixes.percent && edge(affixes.percent.length) === affixes.percent) {
      strip(affixes.percent.length);
      return "percent";
    }
    return null;
  };
  takeSign();
  const leading = takeAffix(false, null);
  if (leading) takeSign();
  const trailing = takeAffix(true, leading);
  const percent = leading === "percent" || trailing === "percent";
  if (!affixes.number.test(rest)) {
    if (leading || trailing) throw new UnparseableTextError(`"${text}" is not a number`);
    return null;
  }
  const plain = (affixes.group ? rest.replaceAll(affixes.group, "") : rest).replace(affixes.decimal, ".");
  const parsed = Number(`${sign}${plain}`);
  return percent ? shiftDecimal(parsed, -2) : parsed;
}

const GROUP_SHAPED = /^-?[1-9]\d{0,2}\.\d{3}$/;

/** Plain text such as `1.234` that a locale grouping with `.` reads as 1234 gets a trailing zero, so it reads back as the same number. */
function unambiguous(text: string, options?: NumberOptions): string {
  if (!GROUP_SHAPED.test(text)) return text;
  const format = columnFormat(options);
  const formatter = format && formatterOf(format, options);
  return formatter && columnAffixes(formatter, format).group === "." ? `${text}0` : text;
}

function plainText(value: number | null, options?: NumberOptions): string {
  if (value == null) return "";
  if (options?.decimals !== undefined && isDecimalText(value)) return roundDecimalText(value, options.decimals);
  return toSafeText(options?.decimals !== undefined ? roundToDecimals(value, options) : value);
}

function NumberCell({ value, options }: CellRenderProps<unknown, number | null, NumberOptions>) {
  return <CellSpan text={displayText(numberCellType, value, options)} />;
}

/** The editor seed is plain number text, so a draft reads in the plain grammar first and in the column locale when that refuses it: an edited `12.555` stays 12.555 on a de-DE column. */
function fromDraft(draft: string, options?: NumberOptions): number | null {
  try {
    return numberCellType.fromText(draft, { ...options, format: undefined, locale: undefined });
  } catch {
    return numberCellType.fromText(draft, options);
  }
}

function parseDraft(draft: string, options?: NumberOptions): number | null {
  try {
    return fromDraft(draft, options);
  } catch {
    return null;
  }
}

/** Rounds to `decimals` and clamps to min/max, the last step of every parse. */
function fitToColumn(value: number, options?: NumberOptions): number {
  if (options?.decimals !== undefined) return clampToDecimals(roundToDecimals(value, options), options, options.decimals);
  return clampNumber(value, options);
}

const PLAIN_DECIMAL_TEXT = /^(-?)(\d*)(?:\.(\d*))?$/;

/** Moves the decimal point of a number's text two places right without a float step: `0.07` gives `7`, `1e-7` gives `1e-5`. */
function percentDraftOf(text: string): string {
  if (!DECIMAL_NUMBER.test(text)) return text;
  const exponent = text.search(/e/i);
  if (exponent !== -1) return `${text.slice(0, exponent)}e${Number(text.slice(exponent + 1)) + 2}`;
  const match = PLAIN_DECIMAL_TEXT.exec(text);
  if (!match || text === "") return text;
  const [, sign = "", whole = "", fraction = ""] = match;
  const digits = `${whole}${fraction.padEnd(2, "0")}`;
  const point = whole.length + 2;
  const rest = digits.slice(point);
  return `${sign}${digits.slice(0, point).replace(/^0+(?=\d)/, "")}${rest === "" ? "" : `.${rest}`}`;
}

/** True when the draft holds the percent sign of the column's format, such as `٪` in ar-SA. */
function hasColumnPercentSign(draft: string, options?: NumberOptions): boolean {
  const format = columnFormat(options);
  const formatter = format && formatterOf(format, options);
  const sign = formatter ? columnAffixes(formatter, format).percent : null;
  return sign !== null && draft.includes(sign);
}

/** A percent draft in stored units: a draft with `%` or the column's percent sign reads through the column format, a bare one moves two places left before the round and clamp. */
function fromPercentDraft(draft: string, options?: NumberOptions): number | null {
  if (draft.includes("%") || hasColumnPercentSign(draft, options)) return numberCellType.fromText(draft, options);
  const parsed = numberCellType.fromText(draft, undefined);
  return parsed === null ? null : fitToColumn(shiftDecimal(parsed, -2), options);
}

function parsePercentDraft(draft: string, options?: NumberOptions): number | null {
  try {
    return fromPercentDraft(draft, options);
  } catch {
    return null;
  }
}

/** The step, bounds, and precision in percentage points. */
function percentStepOptions(options: NumberOptions): NumberOptions {
  const points: NumberOptions = {};
  if (options.step !== undefined) points.step = options.step;
  // below 2 stored decimals the points step in tens or hundreds, so the draft never shows a value the commit rounds away
  if (options.decimals !== undefined) points.decimals = options.decimals - 2;
  if (options.min !== undefined) points.min = shiftDecimal(options.min, 2);
  if (options.max !== undefined) points.max = shiftDecimal(options.max, 2);
  return points;
}

/** `base` one step up or down, clamped to min/max and rounded to `decimals`. */
function steppedValue(base: number, up: boolean, stepOptions?: NumberOptions): number {
  const configuredStep = stepOptions?.step ?? 1;
  const step = stepOptions?.decimals !== undefined ? Math.max(configuredStep, 10 ** -stepOptions.decimals) : configuredStep;
  const raw = base + (up ? step : -step);
  if (stepOptions?.decimals !== undefined) return clampToDecimals(roundToDecimals(raw, stepOptions), stepOptions, stepOptions.decimals);
  const clamped = clampNumber(raw, stepOptions);
  if (clamped !== raw) return clamped;
  // float drift (0.1 + 0.2) rounds away at the finer of the draft's and the step's precision
  return Number(raw.toFixed(Math.max(decimalPlaces(base), decimalPlaces(step))));
}

function NumberEditor(props: CellEditorProps<unknown, number | null, NumberOptions>) {
  const { value, options, pending } = props;
  const percent = options?.editAsPercent === true;
  // seed with the plain text so `decimals` rounding matches and no copy-only trailing zero shows; `format` stays display-only
  const toDraft = (draftValue: number | null) => (percent ? percentDraftOf(plainText(draftValue, options)) : plainText(draftValue, options));
  const { bindings, setDraft } = useCellEditorDraft(props, {
    toDraft,
    toValue: (draft) => (percent ? fromPercentDraft(draft, options) : fromDraft(draft, options)),
  });
  const { ref, onKeyDown, ...rest } = bindings;
  const stepOptions = percent && options ? percentStepOptions(options) : options;

  // stored data can hold text that is not a number
  const storedNumber = typeof value === "number" ? value : null;
  const stepBase = (draft: string): number | null => {
    if (!percent) return parseDraft(draft, options) ?? storedNumber;
    const stored = parsePercentDraft(draft, options) ?? storedNumber;
    return stored === null ? null : shiftDecimal(stored, 2);
  };

  return (
    <Input
      ref={ref}
      {...rest}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") {
          onKeyDown(e);
          return;
        }
        if (pending || isComposingKey(e)) return;
        // step the draft; a cleared draft falls back to the committed value, so an empty
        // cell with a null value has no step base and stays untouched
        const base = stepBase(rest.value);
        if (base === null) return;
        e.preventDefault();
        setDraft(String(steppedValue(base, e.key === "ArrowUp", stepOptions)));
      }}
      className={cn(CELL_INPUT_CLASS, "[text-align:inherit] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none")}
    />
  );
}

/** `number`: comma-decimal and grouped-thousands parse that rejects ambiguous or non-numeric text, min/max clamp, decimals rounding, plain `String()` serialization; `options.format` (implied as `{}` by `options.locale` alone) renders locale formatting — copy, export, and the editor seed keep the raw value (with a trailing zero where the locale would read it as a grouped integer, such as `1.2340` in de-DE), and `fromText` reads text in the locale's separators first, bare or with the column's own currency or percent sign. */
export const numberCellType: CellType<unknown, number | null, NumberOptions> = {
  Cell: NumberCell,
  Editor: NumberEditor,
  numeric: true,
  filter: { operators: [...TEXT_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS, ...SET_FILTER_OPERATORS], valueInput: "number" },
  toText: (value, options) => unambiguous(plainText(value, options), options),
  // search and find match the plain text, without the trailing zero of the copy text
  toSearchText: plainText,
  toDisplayText: (value, options) => {
    if (value == null) return "";
    const format = columnFormat(options);
    if (format && isDecimalText(value)) {
      const formatter = formatterOf(format, options);
      const rounded = options?.decimals === undefined ? value : (roundDecimalText(value, options.decimals) as Intl.StringNumericLiteral); // roundDecimalText returns a numeric string, which Intl accepts as a literal
      return formatter ? formatter.format(rounded) : numberCellType.toText(value, options);
    }
    if (!format || typeof value !== "number") return numberCellType.toText(value, options);
    const formatter = formatterOf(format, options);
    return formatter ? formatter.format(roundToDecimals(value, options)) : numberCellType.toText(value, options);
  },
  fromText: (text, options) => {
    // text in the column locale wins, so `1.234` in a de-DE column reads as its shown 1234
    const local = parseLocaleNumber(text, options);
    if (local !== null) return fitToColumn(local, options);
    let parsed = Number.NaN;
    let ambiguous: unknown = null;
    try {
      const normalized = normalizeNumberText(text);
      if (normalized === "") return null;
      if (DECIMAL_NUMBER.test(normalized)) parsed = Number(normalized);
    } catch (error) {
      ambiguous = error;
    }
    if (Number.isFinite(parsed)) return fitToColumn(parsed, options);
    throw ambiguous ?? new UnparseableTextError(`"${text}" is not a number`);
  },
  clearValue: () => null,
  isEmpty: (value) => value == null,
  compare: compareNumbers,
  align: "end",
};
