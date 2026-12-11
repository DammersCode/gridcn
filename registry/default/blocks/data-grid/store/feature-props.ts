import type { ReactNode } from "react";
import type { ReadonlyRow } from "../types";
import type { ExpandedRuleCtx, ExpandedState } from "../group-types";
import type { DataGridDetailFeature, DataGridTreeFeature } from "./feature-slots";

/** The third argument of `getRowHeight` and of a `detailHeight` function. */
export type RowHeightCtx = {
  /** The px of a plain row: `rowHeight`, or the density height without it. A change reads every row again. */
  readonly rowHeight: number;
};

/** The argument of `renderDetail`. */
export type DetailRenderCtx<TData> = {
  /** The data row that the detail row opens under. */
  row: ReadonlyRow<TData>;
  /** The id of the data row. */
  rowId: string;
  /** The index of the data row in the sorted and filtered view. */
  viewRowIndex: number;
  /** The index of the data row in `data`, as `hasDetail` and `detailHeight` get it. It stays when a sort moves the row. */
  dataRowIndex: number;
  /** Closes this detail row. */
  close(): void;
};

/** The tree, row-height, detail-row, and checked-row-id props of `DataGridSyncProps`. */
export type DataGridFeatureProps<TData> = {
  /**
   * The id of the parent row of `row`; `null`, `undefined`, and `""` make it a root. Set, the view is a tree: a filter keeps the
   * ancestors of each match, a sort orders siblings, and `expanded` names the open parents by row id. Needs `tree`; ignored while `groupBy` is set.
   */
  getParentId?: ((row: ReadonlyRow<TData>, dataRowIndex: number) => string | null | undefined) | undefined;
  /** The tree feature that `getParentId` and `treeToggleColumn` need: `import { treeData } from "@/components/data-grid/tree-data"`, then `tree={treeData}`. Read once at store creation. */
  tree?: DataGridTreeFeature | undefined;
  /**
   * The height in px of a data row; tree rows use it too, while group rows and unloaded rows take `rowHeight`. The grid rounds each
   * result to whole px and clamps it to [16, 10,000]; any other result, not `"auto"` and not a finite number >= 1, takes `rowHeight`. A new function
   * re-reads every row only when the active row or one of 32 sampled rows changes height, so call `refreshRowHeights()` after a change to other rows.
   * Return `"auto"` to size the row to its cells: it takes `rowHeight` until it renders, then its measured height.
   */
  getRowHeight?: ((row: ReadonlyRow<TData>, dataRowIndex: number, ctx: RowHeightCtx) => number | "auto") | undefined;
  /**
   * Whether a group row or tree parent opens by default under `expanded` mode `"rule"`; only `true` opens it, and `ids` flip the answer.
   * `level` counts from 1 and `row` is `undefined` for a group row. With this prop and no `expanded` or `defaultExpanded`, the grid
   * starts in mode `"rule"`. The grid calls the function of the latest render when it lays the rows out: a new function alone lays nothing out again.
   */
  isExpandedByDefault?: ((ctx: ExpandedRuleCtx<TData>) => boolean) | undefined;
  /**
   * Whether a checked tree parent checks its descendants, also under a closed parent. A parent shows mixed while some of its kept
   * descendants are unchecked. On a local tree, row actions, copy, export, and `getSelectedRows()` take the descendants; a server tree
   * takes its loaded rows and keeps delete and duplicate off. Needs `tree`. Read once at store creation.
   */
  checkSubtree?: boolean | undefined;
  /** The column whose cells show the indent and the expand toggle of a tree. Default: the first visible column. */
  treeToggleColumn?: string | undefined;
  /** The detail row feature that `renderDetail` and the other detail props need: `import { detailRows } from "@/components/data-grid/detail-rows"`, then `detail={detailRows}`. Read once at store creation. */
  detail?: DataGridDetailFeature | undefined;
  /** Px of an open detail row, `"auto"` to measure its content (240 until measured), or a function of its row. Numbers are rounded to whole px and clamped to [16, 10,000]; any other result, not `"auto"` and not a finite number >= 1, takes 240. A write re-reads only the rows it replaces; a new function re-reads every open row only when the active row or a sampled open row differs. Default 240. */
  detailHeight?: number | "auto" | ((row: ReadonlyRow<TData>, dataRowIndex: number, ctx: RowHeightCtx) => number | "auto") | undefined;
  /** Whether a data row can open a detail row. Default: every loaded data row; group rows and unloaded rows never have one. */
  hasDetail?: ((row: ReadonlyRow<TData>, dataRowIndex: number) => boolean) | undefined;
  /** How many detail rows outside the window, or closed, stay mounted and hidden, so their content keeps its state (scroll position, form input, a nested grid). Default 0, capped at 50. Needs React 19.2 (`Activity`); an older React keeps none. A row that leaves the view drops its kept detail. */
  keepDetailsMounted?: number | undefined;
  /** The column whose cells show the detail toggle. Default: the first visible column. */
  detailToggleColumn?: string | undefined;
  /** Controlled open detail rows by row id; mode `"expanded"` opens every row except `ids`. An id whose row is not loaded stays and opens with the row. A toggle applies at once and emits. */
  detailExpanded?: ExpandedState | undefined;
  /** Seeds the open detail rows once at store creation. A function runs once on the client after mount. Default: every detail row closed. */
  defaultDetailExpanded?: ExpandedState | (() => ExpandedState | null | undefined) | undefined;
  /** Fires after the user (or `setDetailExpanded`, `toggleDetail`) changes the open detail rows. */
  onDetailExpandedChange?: ((next: ExpandedState) => void) | undefined;
  /** Controlled checked rows by row id, the hidden checks included. Use it with `onCheckedRowIdsChange`. It wins over the `rowIds` of `selection` when it changes last. */
  checkedRowIds?: readonly string[] | undefined;
  /** Seeds the checked rows by row id once at store creation. A function runs once on the client after mount. */
  defaultCheckedRowIds?: readonly string[] | (() => readonly string[] | null | undefined) | undefined;
  /** Fires with every checked row id, the hidden checks included, when the set changes. It does not fire while "all matching" is on. */
  onCheckedRowIdsChange?: ((next: string[]) => void) | undefined;
  /** Renders the content of an open detail row. The detail toggle and the detail rows show only while it is set; without it an open row takes no detail height. A new function re-renders every open detail row. */
  renderDetail?: ((ctx: DetailRenderCtx<TData>) => ReactNode) | undefined;
};
