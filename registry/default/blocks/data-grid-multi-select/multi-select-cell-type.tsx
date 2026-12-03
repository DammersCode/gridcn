"use client";

import type { CellType, FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { compareSelect, toSafeText } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { MultiSelectChips } from "./multi-select-chips";
import { MultiSelectEditor } from "./multi-select-editor";
import { EMPTY_VALUE, isKnown, joinLabels, labelOf, readValues, textToValues, valuesToText, type MultiSelectOptions, type MultiSelectValue, chipsOfValue } from "./multi-select-model";

const filterLists = new WeakMap<FilterSpec, ReadonlySet<string> | null>();

function filterList(filter: FilterSpec): ReadonlySet<string> | null {
  let list = filterLists.get(filter);
  if (list === undefined) {
    list = Array.isArray(filter.value) ? new Set(filter.value.map((entry) => toSafeText(entry).toLowerCase())) : null;
    filterLists.set(filter, list);
  }
  return list;
}

function holdsAnyOf(values: MultiSelectValue, filter: FilterSpec): boolean {
  const list = filterList(filter);
  if (!list) return false;
  if (values.length === 0) return list.has("");
  return values.some((entry) => list.has(entry.toLowerCase()));
}

function compareValues(a: unknown, b: unknown, options: MultiSelectOptions | undefined): number {
  const left = readValues(a);
  const right = readValues(b);
  for (const [i, entry] of left.entries()) {
    const other = right[i];
    if (other === undefined) break;
    const knownLeft = isKnown(entry, options);
    if (knownLeft !== isKnown(other, options)) return knownLeft ? -1 : 1;
    const order = compareSelect(entry, other, options);
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

// the core gives a cell type with this key the grid locale as `options.locale` when the column sets none
const FOLLOWS_GRID_LOCALE: symbol = Symbol.for("gridcn.follows-grid-locale");

/**
 * `multiSelect`: the cell stores the checked choice values in choice order. `toText` writes the labels joined by `", "`, the value
 * in place of an empty label or one that reads back as another choice, and an empty entry, a comma, a quote, or an outer space in
 * quotes; `fromText` reads that text back and rejects a cell with an unknown entry. The display text, such as a group row or a print, shows every label.
 * Sort compares the lists entry by entry with the `select` sort. The filter operators are `isAnyOf`, `isNoneOf`, `empty`, and `notEmpty`.
 */
export const multiSelectCellType: CellType<unknown, MultiSelectValue, MultiSelectOptions> = {
  [FOLLOWS_GRID_LOCALE]: true,
  Cell: MultiSelectChips,
  chips: chipsOfValue,
  Editor: MultiSelectEditor,
  toText: valuesToText,
  toDisplayText: (value, options) => joinLabels(readValues(value).map((entry) => labelOf(entry, options)), options),
  toSearchText: valuesToText,
  fromText: textToValues,
  clearValue: () => EMPTY_VALUE,
  isEmpty: (value) => readValues(value).length === 0,
  isEqual: (a, b) => {
    const left = readValues(a);
    const right = readValues(b);
    return left.length === right.length && left.every((entry, i) => entry === right[i]);
  },
  compare: compareValues,
  filter: {
    operators: ["isAnyOf", "isNoneOf", "empty", "notEmpty"],
    valueInput: "choices",
    match: (value, filter) => {
      const values = readValues(value);
      if (filter.operator === "isAnyOf") return holdsAnyOf(values, filter);
      if (filter.operator === "isNoneOf") return !holdsAnyOf(values, filter);
      if (filter.operator === "empty") return values.length === 0;
      if (filter.operator === "notEmpty") return values.length > 0;
      return false;
    },
    setValues: (value, options) => readValues(value).map((entry) => ({ value: entry, label: labelOf(entry, options) })),
  },
  align: "start",
};
