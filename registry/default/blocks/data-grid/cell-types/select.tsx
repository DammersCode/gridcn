import { use, useEffect, useRef } from "react";
import { isComposingKey } from "../interaction/is-composing-key";
import { DataGridStoreContext } from "../store/store-context";
import { toSafeText } from "./safe-text";
import { UnparseableTextError } from "./safe-from-text";
import type { CellEditorProps, CellRenderProps, CellType, GridCellTypes } from "../types";
import { lazyPart } from "./lazy-part";
import { CellSpan } from "./cell-span";
import { ChoiceChip } from "./choice-chip";
import { SET_FILTER_OPERATORS, TEXT_FILTER_OPERATORS } from "./capabilities";
import { defaultCompareText } from "../sort-filter/default-compare-text";
import { sortCollator } from "../sort-filter/sort-collator";

/** One option of a `select` cell: its stored value, its label, and an optional color. */
export type Choice = { value: string; label: string; color?: string | undefined };
type ChoiceInput = GridCellTypes["select"]["options"]["choices"];
/** `readsBack`: the choices whose trimmed label finds the same choice again, so copy can write the label. `textByValue`: the copy text of each value. */
type ChoiceIndex = { byValue: Map<string, Choice>; byLowerLabel: Map<string, Choice>; readsBack: Set<Choice>; textByValue: Map<string, string> };

const resolvedChoices = new WeakMap<ChoiceInput, readonly Choice[]>();

/** The `{ value, label }` list of a `choices` array: a string becomes a choice with equal value and label. Cached per array. */
export function resolveSelectChoices(input: GridCellTypes["select"]["options"]["choices"] | undefined): readonly Choice[] {
  if (!input) return [];
  let resolved = resolvedChoices.get(input);
  if (resolved) return resolved;
  resolved = input.some((choice) => typeof choice === "string")
    ? input.map((choice) => (typeof choice === "string" ? { value: choice, label: choice } : choice))
    : (input as readonly Choice[]); // no string choices, so the input is already Choice[]
  resolvedChoices.set(input, resolved);
  return resolved;
}

// Per-cell lookups (search, display, copy) stay O(1); keyed by array identity, so an in-place mutation of `choices` is not seen.
const choiceIndexes = new WeakMap<readonly Choice[], ChoiceIndex>();

function choiceIndex(choices: readonly Choice[]): ChoiceIndex {
  let index = choiceIndexes.get(choices);
  if (index) return index;
  index = { byValue: new Map(), byLowerLabel: new Map(), readsBack: new Set(), textByValue: new Map() };
  for (const choice of choices) {
    if (!index.byValue.has(choice.value)) index.byValue.set(choice.value, choice);
    const lower = choice.label.toLowerCase();
    if (!index.byLowerLabel.has(lower)) index.byLowerLabel.set(lower, choice);
  }
  for (const choice of choices) {
    const trimmed = choice.label.trim();
    if (trimmed !== "" && choiceIn(index, trimmed) === choice) index.readsBack.add(choice);
  }
  for (const [value, choice] of index.byValue) index.textByValue.set(value, index.readsBack.has(choice) ? choice.label : value);
  choiceIndexes.set(choices, index);
  return index;
}

const choiceIn = (index: ChoiceIndex, raw: string): Choice | undefined => index.byValue.get(raw) ?? index.byLowerLabel.get(toSafeText(raw).toLowerCase());

// Sort ranks by label per `choices` array; equal labels share a rank, so a sort compares integers.
const choiceRanks = new WeakMap<readonly Choice[], WeakMap<Intl.Collator, Map<string, number>>>();

function choiceRank(choices: readonly Choice[]): Map<string, number> {
  const collator = sortCollator();
  let byCollator = choiceRanks.get(choices);
  if (!byCollator) choiceRanks.set(choices, (byCollator = new WeakMap()));
  let ranks = byCollator.get(collator);
  if (ranks) return ranks;
  ranks = new Map();
  const byLabel = [...choices].sort((a, b) => defaultCompareText(a.label, b.label));
  let rank = -1;
  let previous: string | undefined;
  for (const choice of byLabel) {
    if (previous === undefined || defaultCompareText(previous, choice.label) !== 0) rank++;
    previous = choice.label;
    if (!ranks.has(choice.value)) ranks.set(choice.value, rank);
  }
  byCollator.set(collator, ranks);
  return ranks;
}

/** The choice whose value is `raw`, else the first whose label matches `raw` case-insensitively. */
function findChoice(choices: ChoiceInput | undefined, raw: string): Choice | undefined {
  return choices && choiceIn(choiceIndex(resolveSelectChoices(choices)), raw);
}

/** The built-in `select` cell type's `compare`; the keyed sort recognizes a column that uses it by identity. */
export function compareSelect(a: string | null, b: string | null, options?: GridCellTypes["select"]["options"]): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  const choices = options?.choices;
  if (choices) {
    const ranks = choiceRank(resolveSelectChoices(choices));
    const rankA = ranks.get(a);
    const rankB = ranks.get(b);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
  }
  // NaN for a value whose text conversion throws: the caller orders the pair by text
  try {
    return defaultCompareText(findChoice(choices, a)?.label ?? a, findChoice(choices, b)?.label ?? b);
  } catch {
    return NaN;
  }
}

// the select popup loads after a select cell mounts, not with every grid
const useSelectEditor = lazyPart(() => import("./select-editor"), "the select editor failed to load:");
const preloadSelectEditor = useSelectEditor.preload;

function SelectCell({ value, options, column }: CellRenderProps<unknown, string | null, GridCellTypes["select"]["options"]>) {
  const store = use(DataGridStoreContext);
  // once per page, not an effect per cell, so the chunk is usually in before the first edit; a plain read, since an edit loads it anyway
  if (store && !store.getState().readOnly && column.readOnly !== true && (column.accessorKey !== undefined || column.setValue)) preloadSelectEditor();
  const key = toSafeText(value);
  const choice = findChoice(options?.choices, key);
  if (choice?.color) {
    return (
      // An inline chip follows a text alignment class of the cell.
      <span className="block w-full min-w-0">
        <ChoiceChip label={choice.label} color={choice.color} />
      </span>
    );
  }
  return <CellSpan text={choice?.label ?? key} />;
}

/** A choice with a colour shows as a chip; other values show as text. */
function selectChips(value: unknown, options: GridCellTypes["select"]["options"] | undefined) {
  const choice = findChoice(options?.choices, toSafeText(value));
  return choice?.color ? { labels: [choice.label] } : null;
}

/** Opens on mount once loaded; until then the cell shows its label, and Escape or focus leaving the cell ends the edit, as a failed load does. */
function SelectEditor(props: CellEditorProps<unknown, string | null, GridCellTypes["select"]["options"]>) {
  const Editor = useSelectEditor();
  const { cancel } = props;
  const labelRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (Editor === false) return cancel();
    const cell = Editor ? null : labelRef.current?.closest<HTMLElement>('[role="gridcell"]');
    if (!cell) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isComposingKey(event)) return;
      // the grid must not read a plain Escape as its cancel of the selection, as in the loaded editor
      if (!event.ctrlKey && !event.metaKey && !event.altKey) event.stopPropagation();
      cancel();
    };
    // the loaded editor is modal, so a press on another cell or a Tab out ends the edit before it opens
    const onFocusOut = (event: FocusEvent) => {
      if (!cell.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) cancel();
    };
    cell.addEventListener("keydown", onKeyDown);
    cell.addEventListener("focusout", onFocusOut);
    return () => {
      cell.removeEventListener("keydown", onKeyDown);
      cell.removeEventListener("focusout", onFocusOut);
    };
  }, [Editor, cancel]);
  if (Editor) return <Editor {...props} choices={resolveSelectChoices(props.options?.choices)} />;
  return (
    <span ref={labelRef} aria-busy="true" className="contents">
      <CellSpan text={labelText(props.value, props.options)} />
    </span>
  );
}

function labelText(value: string | null, options?: GridCellTypes["select"]["options"]): string {
  if (value == null) return "";
  const key = toSafeText(value);
  return findChoice(options?.choices, key)?.label ?? key;
}

/** `select`: fromText resolves pasted option values first, then labels (case-insensitive); toText writes the label, or the value where the label would read back as another choice. Display and search show the label. */
export const selectCellType: CellType<unknown, string | null, GridCellTypes["select"]["options"]> = {
  Cell: SelectCell,
  chips: selectChips,
  Editor: SelectEditor,
  toText: (value, options) => {
    if (value == null) return "";
    const key = toSafeText(value);
    if (!options?.choices) return key;
    const index = choiceIndex(resolveSelectChoices(options.choices));
    const text = index.textByValue.get(key);
    if (text !== undefined) return text;
    const choice = index.byLowerLabel.get(key.toLowerCase());
    return choice && index.readsBack.has(choice) ? choice.label : key;
  },
  toDisplayText: labelText,
  // search the label, like the display — the stored value is an opaque choice id
  toSearchText: labelText,
  filter: { operators: [...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS], valueInput: "choices" },
  fromText: (text, options) => {
    // copy writes a value with outer spaces, or of spaces only, as it is when its label reads as another choice
    const exact = text !== "" && options?.choices ? choiceIndex(resolveSelectChoices(options.choices)).byValue.get(text) : undefined;
    if (exact) return exact.value;
    const trimmed = text.trim();
    if (trimmed === "") return null;
    const choice = findChoice(options?.choices, trimmed);
    if (!choice) throw new UnparseableTextError("not a choice");
    return choice.value;
  },
  clearValue: () => null,
  isEmpty: (value) => value == null,
  // sort by the label the user sees, not the opaque stored value
  compare: compareSelect,
  align: "start",
};
