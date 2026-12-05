import { CompactSelection } from "../selection/compact-selection";
import { fullViewOf } from "./compute";
import { treeFeatureOf } from "./feature-slots";
import type { DataGridStoreState } from "./types";
import { nextAnnouncement } from "./announcements";
import { warnerOf } from "./group-view";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A check decision: 0 unchecked, 1 checked, 2 exact (checks the row itself, acts as unchecked below it). */
export type CheckDecision = 0 | 1 | 2;

/** The check rule of a tree (client trees, and server trees under `checkSubtree`), evaluated for the view `view`. */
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
  /** A `checked` or `exact` decision exists. */
  readonly decided: boolean;
  /** The checked set covers every kept row. */
  readonly allKept: boolean;
  /** The checked set plus the remembered rows; `null` while a checked server row has unloaded descendants. */
  readonly count: number | null;
};

/** The decisions of a check rule, without its evaluation. */
export type CheckRule = Pick<TreeChecks, "all" | "decisions" | "paths">;

/** The checked state of a tree: which rows are checked and which are partly checked. */
export type TreeCheckState = {
  /** The check rule of a tree; `null` for the empty rule, on a flat grid, and on a server tree without `checkSubtree`. */
  treeChecks: TreeChecks | null;
};


/** The tree feature's check rule on a client tree, and on a server tree with `checkSubtree`. */
export const treeChecksOf = (s: Pick<DataGridStoreState, "checkSubtree"> & { viewIndex: readonly number[] }) => treeFeatureOf(fullViewOf(s.viewIndex))?.checks(s);

/** The ids of the checked rows a filter or a page hides. */
export const rememberedRowIds = (s: Pick<DataGridStoreState, "hiddenCheckedRowIds" | "treeChecks">): Iterable<string> => s.treeChecks?.remembered ?? s.hiddenCheckedRowIds;

/** On a tree with a check rule every kept row loses its check and the remembered rows keep theirs; `{}` otherwise. */
export const dropShownChecks = (s: DataGridStoreState, before: DataGridStoreState): Partial<DataGridStoreState> => treeChecksOf(s)?.dropShown(s, before.treeChecks?.remembered) ?? {};

/** On a tree with a check rule and no cell range, the state with the checked set in tree order as its view and as its row channel, so copy, cut, and clear take collapsed rows too. */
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

/**
 * Whether the checked rows hold unloaded rows: a checked server tree row with unloaded descendants and no cell range.
 * Reads then take the loaded rows; a write sets the patch it returns: it changes nothing and announces `labels.grid.checkedRowsUnloaded`.
 */
export function checkedRowsUnloaded(s: DataGridStoreState, write: boolean): Pick<DataGridStoreState, "liveAnnouncement"> | null {
  if (s.selection.current || s.treeChecks?.count !== null) return null;
  if (write && process.env.NODE_ENV !== "production") warnerOf(s.dataWrite)("unloaded checks", "cut and clear change nothing while a checked server tree row has unloaded descendants; open those rows first, or act on getSelectedRows() on your server");
  return { liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "checkedRowsUnloaded", 0) };
}

/** `patch` with the check rule of a tree written for the state the patch makes, in one store write. */
export const withChecks = (s: DataGridStoreState, patch: Partial<DataGridStoreState>, after: (next: DataGridStoreState) => Partial<DataGridStoreState>): Partial<DataGridStoreState> =>
  s.treeChecks ? { ...patch, ...after({ ...s, ...patch }) } : patch;

export const rememberedCount = (s: Pick<DataGridStoreState, "hiddenCheckedRowIds" | "treeChecks">): number => s.treeChecks?.remembered.length ?? s.hiddenCheckedRowIds.size;
