import { useEffect, useRef, useState, type CSSProperties } from "react";
import { isComposingKey } from "../interaction/is-composing-key";
import { toSafeText } from "./safe-text";
import { UnparseableTextError } from "./safe-from-text";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { CellEditorProps, CellRenderProps, CellType, GridCellTypes } from "../types";
import { CellSpan } from "./cell-span";
import { ChoiceChip } from "./choice-chip";
import { SET_FILTER_OPERATORS, TEXT_FILTER_OPERATORS } from "./capabilities";
import { useCommitGuard } from "../interaction/use-commit-guard";
import { columnLabelText } from "../columns/column-format-helpers";
import { defaultCompareText } from "../sort-filter/default-compare-text";
import { sortCollator } from "../sort-filter/sort-collator";

type Choice = { value: string; label: string; color?: string | undefined };
type ChoiceInput = GridCellTypes["select"]["options"]["choices"];
/** `readsBack`: the choices whose trimmed label finds the same choice again, so copy can write the label. `textByValue`: the copy text of each value. */
type ChoiceIndex = { byValue: Map<string, Choice>; byLowerLabel: Map<string, Choice>; readsBack: Set<Choice>; textByValue: Map<string, string> };

const resolvedChoices = new WeakMap<ChoiceInput, readonly Choice[]>();

/** The `{ value, label }` list of a `choices` array: a string becomes a choice with equal value and label. Cached per array. */
export function resolveSelectChoices(input: ChoiceInput | undefined): readonly Choice[] {
  if (!input) return [];
  let resolved = resolvedChoices.get(input);
  if (resolved) return resolved;
  resolved = input.some((choice) => typeof choice === "string")
    ? input.map((choice) => (typeof choice === "string" ? { value: choice, label: choice } : choice))
    : (input as readonly Choice[]);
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

function SelectCell({ value, options }: CellRenderProps<unknown, string | null, GridCellTypes["select"]["options"]>) {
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

const OPEN_KEYS: ReadonlySet<string> = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

/** Opens on mount; picking an option commits immediately (no separate confirm step). */
function SelectEditor({ value, options, onChange, commit, cancel, column, pending, rejectionCount }: CellEditorProps<unknown, string | null, GridCellTypes["select"]["options"]>) {
  const [open, setOpen] = useState(true);
  const committed = useCommitGuard();
  const cancelled = useCommitGuard();
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Re-arm on each rejection, not on pending->false (that also fires on the cancel right before unmount); see CellEditorProps.rejectionCount.
  const lastRejectionCount = useRef(rejectionCount ?? 0);
  useEffect(() => {
    if ((rejectionCount ?? 0) !== lastRejectionCount.current) committed.reset();
    lastRejectionCount.current = rejectionCount ?? 0;
  }, [rejectionCount, committed]);

  // A pick closes the list and the grid focuses the cell, so while the edit waits on a validation or holds a rejected pick, this editor reads the cell's keys.
  useEffect(() => {
    const cell = open ? null : triggerRef.current?.closest<HTMLElement>('[role="gridcell"]');
    if (!cell) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingKey(event)) return;
      if (event.key === "Escape") {
        if (!(pending ? cancelled : committed).tryCommit()) return;
        // the grid must not read a plain Escape as its cancel of the selection; a chord stays for an editing-scoped command
        if (!event.ctrlKey && !event.metaKey && !event.altKey) event.stopPropagation();
        cancel();
      } else if (!pending && OPEN_KEYS.has(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // the key goes on to the grid, which runs an editing-scoped command bound to it
        event.preventDefault();
        setOpen(true);
      }
    };
    cell.addEventListener("keydown", onKeyDown);
    return () => cell.removeEventListener("keydown", onKeyDown);
  }, [open, pending, cancel, cancelled, committed]);

  return (
    <Select
      value={value ?? ""}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // picking an option also closes the select, firing this with `next: false` after commit already ran
        if (!next && committed.tryCommit()) cancel();
      }}
      onValueChange={(next) => {
        if (!committed.tryCommit()) return;
        onChange(next === "" || next == null ? null : next);
        commit({ dx: 0, dy: 0 });
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        aria-label={columnLabelText(column)}
        className="size-full justify-start rounded-[inherit] border-none p-0 text-sm shadow-none outline-none focus-visible:ring-0 [&_svg]:hidden">
        <SelectValue placeholder="" />
      </SelectTrigger>
      <SelectContent data-grid-cell-editor="">
        {resolveSelectChoices(options?.choices).map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.color && <span aria-hidden className="size-2 shrink-0 self-center rounded-full bg-(--choice-color)" style={{ "--choice-color": choice.color } as CSSProperties} />}
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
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
