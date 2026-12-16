import type { AnyColumnDef, GateContext, GridCellTypes } from "@/registry/default/blocks/data-grid/data-grid";
import { canonicalLocale, mergeLabelLayers, resolveSelectChoices, toSafeText, UnparseableTextError, type DataGridMultiSelectLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";

/** Text the editor and the cell show; each field falls back to English. */
export type MultiSelectLabels = DataGridMultiSelectLabels;

/** Column `options` of the `multiSelect` cell type. */
export type MultiSelectOptions = {
  /** Same shape as `select` choices, `color` included. The cell stores choice values. Pass a new array to change them. */
  choices: GridCellTypes["select"]["options"]["choices"];
  /** The most chips a cell shows, at most 20. Without it, the cell shows every chip that fits whole, then "+N". */
  maxChips?: number | undefined;
  /** Language of the separator between labels in the display text. Default: the grid `locale`, which defaults to `"en-US"`. */
  locale?: string | undefined;
  labels?: { [K in keyof MultiSelectLabels]?: MultiSelectLabels[K] | undefined } | undefined;
  /**
   * Lets the user create a choice from search text that equals no label or value, in any letter case. Return the new choice, or `null` to create nothing. The editor
   * keeps the choice until `choices` holds its value, so add it to `choices`. Paste, fill, and import never call it.
   */
  onCreateChoice?: ((payload: MultiSelectCreateContext, ctx: GateContext) => MultiSelectChoice | null | Promise<MultiSelectChoice | null>) | undefined;
};

/** One entry of `choices`: a string is its own value and label. */
export type MultiSelectChoice = MultiSelectOptions["choices"][number];

/** The payload of `onCreateChoice`: the trimmed search text and the column. `ctx.signal`, the second argument, aborts when the editor closes. */
export type MultiSelectCreateContext = { text: string; column: AnyColumnDef; /** @deprecated Read `ctx.signal`, the second argument; removed in 3.0. */ signal: AbortSignal };

/** A `multiSelect` cell stores the checked choice values in choice order; `[]` is empty. */
export type MultiSelectValue = readonly string[];

export const DEFAULT_LABELS: MultiSelectLabels = {
  search: "Search",
  noResults: "No results",
  selectedCount: (count) => `${count} selected`,
  moreCount: (count) => `+${count}`,
  create: (text) => `Create “${text}”`,
  removed: (label) => `Removed ${label}`,
};

/** The defaults, then the grid's `labels.multiSelect`, then the column's `options.labels`; the checked count reads in the grid locale. */
export function resolveMultiSelectLabels(grid: { locale: string; labels: { multiSelect?: Partial<MultiSelectLabels> | undefined } }, column: MultiSelectOptions["labels"]): MultiSelectLabels {
  const locale = canonicalLocale(grid.locale);
  const selectedCount = (count: number) => `${count.toLocaleString(locale)} selected`;
  const moreCount = (count: number) => `+${count.toLocaleString(locale)}`;
  return mergeLabelLayers<MultiSelectLabels>(DEFAULT_LABELS, { selectedCount, moreCount }, grid.labels.multiSelect, column);
}

const listFormats = new Map<string, Intl.ListFormat>();
const MAX_LIST_FORMATS = 16;

/** The labels as one list in the separator of the column locale: `a, b` in English, `a、b` in Japanese. */
export function joinLabels(labels: readonly string[], options: MultiSelectOptions | undefined): string {
  const locale = options?.locale ?? "en-US";
  let format = listFormats.get(locale);
  if (!format) {
    if (listFormats.size >= MAX_LIST_FORMATS) listFormats.clear();
    listFormats.set(locale, (format = new Intl.ListFormat(canonicalLocale(locale), { type: "unit" })));
  }
  return format.format(labels);
}

export const EMPTY_VALUE: MultiSelectValue = Object.freeze([]);
export const MAX_TEXT_LENGTH = 10_000;
export const MAX_ENTRIES = 1_000;
// bounds the chips a cell renders to measure them
const MAX_RENDERED_CHIPS = 20;

type Choice = ReturnType<typeof resolveSelectChoices>[number];
type ChoiceIndex = { order: Map<string, number>; byValue: Map<string, Choice>; byLowerLabel: Map<string, Choice> };

const indexes = new WeakMap<readonly Choice[], ChoiceIndex>();

export const choicesOf = (options: MultiSelectOptions | undefined): readonly Choice[] => resolveSelectChoices(options?.choices);

/** `options` with the `extra` choices whose value `choices` lacks appended, so the app's own choice wins; `options` itself when none is added. */
export function withChoices(options: MultiSelectOptions | undefined, extra: readonly Choice[]): MultiSelectOptions | undefined {
  const added = extra.filter((choice) => !isKnown(choice.value, options));
  return added.length === 0 ? options : { ...options, choices: [...choicesOf(options), ...added] };
}

function choiceIndexOf(options: MultiSelectOptions | undefined): ChoiceIndex {
  const choices = choicesOf(options);
  const cached = indexes.get(choices);
  if (cached) return cached;
  const index: ChoiceIndex = { order: new Map(), byValue: new Map(), byLowerLabel: new Map() };
  choices.forEach((choice, position) => {
    if (!index.byValue.has(choice.value)) {
      index.byValue.set(choice.value, choice);
      index.order.set(choice.value, position);
    }
    const lower = choice.label.toLowerCase();
    if (!index.byLowerLabel.has(lower)) index.byLowerLabel.set(lower, choice);
  });
  indexes.set(choices, index);
  return index;
}

/** The stored values of a raw cell value: anything that is not an array reads as empty. */
export function readValues(value: unknown): MultiSelectValue {
  if (!Array.isArray(value) || value.length === 0) return EMPTY_VALUE;
  return value.every((entry): entry is string => typeof entry === "string") ? value : value.map(toSafeText);
}

export const choiceOf = (value: string, options: MultiSelectOptions | undefined): Choice | undefined => choiceIndexOf(options).byValue.get(value);

export const labelOf = (value: string, options: MultiSelectOptions | undefined): string => choiceOf(value, options)?.label ?? value;

export const isKnown = (value: string, options: MultiSelectOptions | undefined): boolean => choiceIndexOf(options).byValue.has(value);

export function maxChipsOf(options: MultiSelectOptions | undefined): number {
  const max = options?.maxChips;
  return typeof max === "number" && Number.isInteger(max) && max >= 0 ? Math.min(max, MAX_RENDERED_CHIPS) : MAX_RENDERED_CHIPS;
}

/** The chips a cell can show for `values` and the widest `+N` it can reserve beside them; empty when none can be hidden. `moreCount` defaults to the column label. */
export function chipTextsOf(values: readonly string[], options: MultiSelectOptions | undefined, moreCount: MultiSelectLabels["moreCount"] = options?.labels?.moreCount ?? DEFAULT_LABELS.moreCount): { labels: string[]; more: string; total: number } {
  const labels = values.slice(0, maxChipsOf(options)).map((entry) => labelOf(entry, options));
  // the cell shows from 1 to all candidates, and in some languages the plural of a smaller count is longer
  const more = labels.reduce((longest, _, index) => {
    const hidden = values.length - (index + 1);
    const text = hidden > 0 ? moreCount(hidden) : "";
    return text.length > longest.length ? text : longest;
  }, "");
  return { labels, more, total: values.length };
}

/** What autosize fits: every candidate chip, and the reserved `+N` where `maxChips` hides values. */
export function chipsOfValue(value: unknown, options: MultiSelectOptions | undefined, grid?: Parameters<typeof resolveMultiSelectLabels>[0]): { labels: readonly string[]; overflow?: string | undefined } | null {
  const values = readValues(value);
  if (values.length === 0) return null;
  const moreCount = grid ? resolveMultiSelectLabels(grid, options?.labels).moreCount : (options?.labels?.moreCount ?? DEFAULT_LABELS.moreCount);
  const { labels, more } = chipTextsOf(values, options, moreCount);
  if (labels.length === values.length) return { labels };
  return { labels, overflow: more || moreCount(values.length) };
}

/** Each value once, known values in choice order, then unknown values in their own order. */
export function canonicalValues(values: readonly string[], options: MultiSelectOptions | undefined): MultiSelectValue {
  if (values.length === 0) return EMPTY_VALUE;
  const { order } = choiceIndexOf(options);
  const unique = [...new Set(values)];
  const rank = (value: string) => order.get(value) ?? Number.MAX_SAFE_INTEGER;
  return unique.map((value, i) => [value, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([value]) => value);
}

/** `values` with `value` added once before the first value that comes after it in choice order; the other values keep their order and repeats. */
export function withValue(values: readonly string[], value: string, options: MultiSelectOptions | undefined): MultiSelectValue {
  if (values.includes(value)) return values;
  const { order } = choiceIndexOf(options);
  const rank = (entry: string) => order.get(entry) ?? Number.MAX_SAFE_INTEGER;
  const at = values.findIndex((entry) => rank(entry) > rank(value));
  return at === -1 ? [...values, value] : [...values.slice(0, at), value, ...values.slice(at)];
}

const needsQuotes = (text: string) => text === "" || text.includes(",") || text.includes('"') || text !== text.trim();

/** The CSV field form of one entry: quoted with `""` for a quote when it is empty, holds `,` or `"`, or starts or ends with a space. */
export const quoteField = (text: string): string => (needsQuotes(text) ? `"${text.replaceAll('"', '""')}"` : text);

const resolveField = (field: string, index: ChoiceIndex): Choice | undefined => index.byValue.get(field) ?? index.byLowerLabel.get(field.toLowerCase());

/** The label of `entry` when it reads back to `entry`, else the raw value: an empty label, or one that a value or an earlier label claims, would read as another choice. */
function entryText(entry: string, options: MultiSelectOptions | undefined): string {
  const label = labelOf(entry, options);
  return label !== "" && resolveField(label, choiceIndexOf(options))?.value === entry ? label : entry;
}

export function valuesToText(value: unknown, options: MultiSelectOptions | undefined): string {
  return readValues(value).map((entry) => quoteField(entryText(entry, options))).join(", ");
}

/** The quoted field that opens at `start`, with `""` read as `"`, and the index after its closing quote. */
function readQuotedField(text: string, start: number): { field: string; end: number } {
  let field = "";
  let i = start + 1;
  for (;;) {
    if (i >= text.length) throw new UnparseableTextError("an open quote");
    if (text[i] === '"') {
      if (text[i + 1] !== '"') return { field, end: i + 1 };
      field += '"';
      i += 2;
    } else field += text[i++];
  }
}

/** Splits `text` into its CSV fields in one pass; an unquoted field is trimmed and dropped when empty, a quoted one kept as written. */
export function splitFields(text: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i <= text.length) {
    while (text[i] === " ") i++;
    if (text[i] === '"') {
      const quoted = readQuotedField(text, i);
      i = quoted.end;
      while (text[i] === " ") i++;
      if (i < text.length && text[i] !== ",") throw new UnparseableTextError("text after a closing quote");
      fields.push(quoted.field);
    } else {
      const end = text.indexOf(",", i);
      const stop = end === -1 ? text.length : end;
      const field = text.slice(i, stop).trim();
      if (field !== "") fields.push(field);
      i = stop;
    }
    if (fields.length > MAX_ENTRIES) throw new UnparseableTextError("too many entries");
    if (i >= text.length) break;
    i++;
  }
  return fields;
}

/** Reads `toText` output back: each entry resolves by value, then by label in any letter case; one unknown entry rejects the cell. `""` is the empty value. */
export function textToValues(text: string, options: MultiSelectOptions | undefined): MultiSelectValue {
  const trimmed = text.trim();
  if (trimmed === "") return EMPTY_VALUE;
  if (trimmed.length > MAX_TEXT_LENGTH) throw new UnparseableTextError("text too long");
  const index = choiceIndexOf(options);
  const values: string[] = [];
  for (const field of splitFields(trimmed)) {
    const choice = resolveField(field, index);
    if (!choice) throw new UnparseableTextError("not a choice");
    values.push(choice.value);
  }
  return canonicalValues(values, options);
}
