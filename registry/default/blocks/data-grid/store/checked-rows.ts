import { CompactSelection } from "../selection/compact-selection";
import { fullViewOf } from "./compute";
import { treeFeatureOf } from "./feature-slots";
import type { DataGridStoreState } from "./types";

/** A check decision: 0 unchecked, 1 checked, 2 exact (checks the row itself, acts as unchecked below it). */
export type CheckDecision = 0 | 1 | 2;

/** The check rule of a `checkSubtree` tree, evaluated for the view `view`. */
export type TreeChecks = {
  readonly all: boolean;
  readonly decisions: ReadonlyMap<string, CheckDecision>;
  /** Server trees: the ancestor ids of each decided row, nearest first. */
  readonly paths: ReadonlyMap<string, readonly string[]>;
  readonly view: readonly number[];
  /** Data indexes of the checked set in tree order. */
  readonly checked: readonly number[];
  readonly checkedIds: readonly string[];
  /** View rows that show mixed. */
  readonly mixed: CompactSelection;
  readonly remembered: readonly string[];
  /** Server trees: loaded rows whose own state is checked but that show mixed. */
  readonly mixedIds: readonly string[];
  /** The checked set covers every kept row. */
  readonly allKept: boolean;
  /** The checked set plus the remembered rows; `null` while a checked server row has unloaded descendants. */
  readonly count: number | null;
};

export type TreeCheckState = {
  /** The check rule of a `checkSubtree` tree; `null` for the empty rule and without `checkSubtree`. */
  treeChecks: TreeChecks | null;
};


/** The tree feature's check rule when `checkSubtree` is on and the view is a tree. */
export const treeChecksOf = (s: Pick<DataGridStoreState, "checkSubtree"> & { viewIndex: readonly number[] }) => (s.checkSubtree ? treeFeatureOf(fullViewOf(s.viewIndex))?.checks : undefined);

/** The ids of the checked rows a filter or a page hides. */
export const rememberedRowIds = (s: Pick<DataGridStoreState, "hiddenCheckedRowIds" | "treeChecks">): Iterable<string> => s.treeChecks?.remembered ?? s.hiddenCheckedRowIds;

/** Under `checkSubtree` every kept row loses its check and the remembered rows keep theirs; `{}` otherwise. */
export const dropShownChecks = (s: DataGridStoreState, before: DataGridStoreState): Partial<DataGridStoreState> => treeChecksOf(s)?.dropShown(s, before.treeChecks?.remembered) ?? {};

/** Under `checkSubtree` without a cell range, the state with the checked set in tree order as its view and as its row channel, so copy, cut, and clear take collapsed rows too. */
export function checkedRowsView<S extends Pick<DataGridStoreState, "treeChecks" | "selection" | "viewIndex">>(s: S): S {
  const checked = s.treeChecks?.checked;
  if (!checked?.length || s.selection.current) return s;
  return { ...s, viewIndex: checked, selection: { ...s.selection, rows: CompactSelection.fromSingleSelection([0, checked.length]) } };
}

/** `s` with its check rule frozen for a change of filters, join, or search, on a grid that does not hold every row (a server tree, `filterMode="server"`): the change never widens a check. */
export function freezeForSpec(s: DataGridStoreState): DataGridStoreState {
  const patch = s.treeChecks && (s.filterMode === "server" || s.groupMode === "server") ? treeChecksOf(s)?.freeze(s) : undefined;
  return patch ? { ...s, ...patch } : s;
}

export const rememberedCount = (s: Pick<DataGridStoreState, "hiddenCheckedRowIds" | "treeChecks">): number => s.treeChecks?.remembered.length ?? s.hiddenCheckedRowIds.size;
