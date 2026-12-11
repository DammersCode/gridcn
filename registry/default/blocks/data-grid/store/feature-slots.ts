import type { ComponentType, ReactNode } from "react";
import { reportCallbackErrorOnce } from "./write-ack";
import type { DataGridDetailRowProps } from "../rows/detail-row";
import type { keepDetails } from "../rows/kept-details";
import type { DataGridDetailToggleProps } from "../rows/detail-toggle";
import type { DataGridTreeLeadProps } from "../rows/tree-lead";
import type { SearchMatch } from "../sort-filter/find-search-matches";
import type { DataGridDetailShadowMaskProps } from "../virtualization/use-detail-shadow-mask";
import type { createDetailRows, requestDetailFocus } from "./detail-state";
import { COLLAPSED, type OpenTest } from "./group-state";
import { clientSearchNarrows } from "./view-filters";
import type { TreeViewFeature } from "./tree-ops";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { hasActiveFilters } from "../sort-filter/filter-tree";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

declare const treeFeature: unique symbol;
declare const detailFeature: unique symbol;

/** The value of the `tree` prop: `treeData` from `tree-data.ts`. Opaque: only the grid reads its members. */
export type DataGridTreeFeature = { readonly [treeFeature]: true };

/** The value of the `detail` prop: `detailRows` from `detail-rows.ts`. Opaque: only the grid reads its members. */
export type DataGridDetailFeature = { readonly [detailFeature]: true };

/** Seals the members of a feature into the opaque value of its prop. */
export function sealFeature(feature: TreeFeature): DataGridTreeFeature;
export function sealFeature(feature: DetailFeature): DataGridDetailFeature;
export function sealFeature(feature: TreeFeature | DetailFeature): DataGridTreeFeature | DataGridDetailFeature {
  // the brand is type-only: the prop value is the feature object itself
  return feature as unknown as DataGridTreeFeature & DataGridDetailFeature;
}

/** What the grid reads from {@link DataGridTreeFeature}. */
export type TreeFeature = TreeViewFeature & { Lead: (props: DataGridTreeLeadProps) => ReactNode };

/** What the grid reads from {@link DataGridDetailFeature}. */
export type DetailFeature = {
  createDetailRows: typeof createDetailRows;
  requestDetailFocus: typeof requestDetailFocus;
  Row: ComponentType<DataGridDetailRowProps>;
  keepDetails: typeof keepDetails;
  Toggle: ComponentType<DataGridDetailToggleProps>;
  ShadowMask: ComponentType<DataGridDetailShadowMaskProps>;
};

type FeatureProps = Pick<InternalSyncProps, "getParentId" | "treeToggleColumn" | "checkSubtree" | "renderDetail" | "detailHeight" | "hasDetail" | "detailToggleColumn" | "keepDetailsMounted" | "detailExpanded" | "defaultDetailExpanded" | "onDetailExpandedChange">;

const usedProps = (props: Partial<FeatureProps>, keys: readonly (keyof FeatureProps)[]): string => keys.filter((key) => props[key] !== undefined && props[key] !== false).join(", ");

/** `props` without the props of a feature the grid did not get, so such a grid never applies half of a feature. */
export function withoutMissingFeatures<Props extends Partial<FeatureProps>>(props: Props, features: Pick<InternalSyncProps, "tree" | "detail">, warnOnce: (key: string, message: () => string) => void): Props {
  let next = props;
  const treeProps = features.tree ? "" : usedProps(props, ["getParentId", "treeToggleColumn", "checkSubtree"]);
  if (treeProps) {
    if (process.env.NODE_ENV !== "production") warnOnce("tree feature missing", () => `the tree feature is missing, so the grid ignores ${treeProps} and shows the rows flat. Add import { treeData } from "@/components/data-grid/tree-data" and pass tree={treeData} to the grid. The grid reads tree once, when it mounts: pass it from the first render, or remount the grid with a new key.`);
    next = { ...next, getParentId: undefined, treeToggleColumn: undefined, checkSubtree: undefined };
  }
  if (process.env.NODE_ENV !== "production" && features.tree && props.checkSubtree && !props.getParentId) warnOnce("check subtree without tree", () => "checkSubtree needs a tree view, so the grid ignores it. Pass tree={treeData} and getParentId.");
  const detailProps = features.detail ? "" : usedProps(props, ["renderDetail", "detailHeight", "hasDetail", "detailToggleColumn", "detailExpanded", "defaultDetailExpanded", "onDetailExpandedChange", "keepDetailsMounted"]);
  if (detailProps) {
    if (process.env.NODE_ENV !== "production") warnOnce("detail feature missing", () => `the detail feature is missing, so the grid ignores ${detailProps} and shows no detail row. Add import { detailRows } from "@/components/data-grid/detail-rows" and pass detail={detailRows} to the grid. The grid reads detail once, when it mounts: pass it from the first render, or remount the grid with a new key.`);
    next = { ...next, renderDetail: undefined, detailHeight: undefined, hasDetail: undefined, detailToggleColumn: undefined, keepDetailsMounted: undefined, detailExpanded: undefined, defaultDetailExpanded: undefined, onDetailExpandedChange: undefined };
  }
  return next;
}

const noop = () => {};

/** The detail rows of a grid without the detail feature: no row opens one, and the detail actions do nothing. */
export function createNoDetailRows(): ReturnType<typeof createDetailRows> {
  return {
    initialState: () => ({ detailExpanded: COLLAPSED, detailExpandedControlled: false }),
    openOf: () => ({ open: null, changed: false, renamed: null }),
    adopt: () => false,
    refresh: noop,
    rename: noop,
    hasDetail: () => false,
    detailAt: () => null,
    isAuto: () => false,
    measure: () => false,
    sync: (current) => current,
    actions: () => ({ setDetailExpanded: noop, toggleDetail: noop }),
  };
}

const featureByView = new WeakMap<readonly number[], TreeViewFeature>();

/** Marks `view` as a tree view that `feature` built, so the readers below answer for it. */
export function registerTreeView<View extends readonly number[] | null>(view: View, feature: TreeViewFeature): View {
  if (view) featureByView.set(view, feature);
  return view;
}

/** The tree feature that built the full view `full`; `undefined` for a flat or grouped view. */
export const treeFeatureOf = (full: readonly number[]): TreeViewFeature | undefined => featureByView.get(full);

/** Every row the tree view `full` keeps, in view order with each parent open; `null` when `full` is no tree view. */
export const treeLeavesOf = (full: readonly number[]): readonly number[] | null => featureByView.get(full)?.treeLeavesOf(full) ?? null;

/** Turns hit rows of {@link treeLeavesOf} `full` into rows of `full`; a hit under a closed parent gets row -1. */
export function treeHitsToView(matches: SearchMatch[], full: readonly number[]): void {
  featureByView.get(full)?.treeHitsToView(matches, full);
}

/** The tree view `full` flattened again under `isOpen`; `null` when `full` is no tree view. */
export function reflattenTreeView(full: readonly number[], isOpen: OpenTest): number[] | null {
  const feature = featureByView.get(full);
  return feature ? registerTreeView(feature.reflattenTreeView(full, isOpen), feature) : null;
}

/** Whether the row `rowId` of the tree view `full` can open; `null` when `full` is no tree view. */
export const treeRowHasChildren = (full: readonly number[], rowId: string): boolean | null => featureByView.get(full)?.treeRowHasChildren(full, rowId) ?? null;

/** The 1-based level and the data index of the row `rowId` of the tree view `full`; `null` when `full` is no tree view or does not hold the row. */
export const treeRowOf = (full: readonly number[], rowId: string): { level: number; dataIndex: number } | null => featureByView.get(full)?.treeRowOf(full, rowId) ?? null;

/** The row ids of the parents of `rowId` in the tree view `full`, nearest first; `null` when `full` is no tree view or does not hold the row. */
export const treeAncestorIds = (full: readonly number[], rowId: string): string[] | null => featureByView.get(full)?.treeAncestorIds(full, rowId) ?? null;

/** Asks again for the failed list of the open parent `rowId` of the server tree view `full`; `false` when it is no such parent. */
export const retryServerTreeParent = (full: readonly number[], rowId: string): boolean => featureByView.get(full)?.retryServerTreeParent(full, rowId) ?? false;

/** The child list status of `viewRow` in the server tree view `full`. */
export const serverTreeStatusAt = (full: readonly number[], viewRow: number): "loading" | "failed" | undefined => featureByView.get(full)?.serverTreeStatusAt(full, viewRow);

type HeldState = Pick<DataGridStoreState, "filterState" | "searchText" | "searchMode" | "filterMode" | "groupMode" | "serverGroupLayout">;

/** Whether the parent at `viewRow` of the full view `full` is held open; a server tree parent whose list failed stays toggleable, so its toggle retries. */
export function treeRowHeldOpen(s: HeldState, full: readonly number[], viewRow: number): boolean {
  return treeParentsHeldOpen(s) && serverTreeStatusAt(full, viewRow) !== "failed";
}

/** Whether every tree parent shows open whatever `expanded` says: under a filter or a client search, and under a search of a server tree. */
export function treeParentsHeldOpen(s: HeldState): boolean {
  return hasActiveFilters(s.filterState) || clientSearchNarrows(s) || (s.groupMode === "server" && s.serverGroupLayout?.tree !== undefined && s.searchText.trim() !== "");
}

/** Indent steps a tree row at `level` shows: at most 31, so deeper rows keep their true `aria-level` without the indent. */
export const treeIndentSteps = (level: number): number => Math.min(Math.max(level - 1, 0), 31);

/** The parent id of `row`; a throw makes the row a root, and the first one per `scope` (the grid's warner) goes to `reportError`. */
export function parentIdOf<TData>(getParentId: (row: TData, index: number) => string | null | undefined, row: TData, index: number, scope: object): string | null | undefined {
  try {
    return getParentId(row, index);
  } catch (error) {
    reportCallbackErrorOnce(scope, "getParentId", "getParentId threw, so the row renders as a root:", error);
    return null;
  }
}
