import type { StoreApi } from "zustand/vanilla";
import type { ExpandedState, PivotSpec } from "../group-types";
import { selectCell } from "../selection";
import { flattenGroupTree, groupIdsOfRow, type GroupTree } from "../sort-filter/build-group-view";
import { computeSearchMatches, computeViewIndex, fullViewOf, viewFilters, viewSorts, viewWindowOf, windowView } from "./compute";
import { emitAfterWrites, resetDeferredRows, type DataWriteContext } from "./data-write";
import { groupAnnouncementLabel, nextAnnouncement, tooManyOpenAnnouncement } from "./announcements";
import { EXPANDED, COLLAPSED, expandedTest, depthExpandedState, normalizeExpanded, normalizeGroupBy, sameExpanded, sameGroupBy, toggleExpanded } from "./group-state";
import { groupRowExpandable } from "./group-positions";
import { normalizePivot, rememberEmitted, requestedGroupByOf } from "./group-sync";
import { groupingOf, warnGroupOnce } from "./group-view";
import { viewRowOfDataIndex } from "./row-index";
import { clearStaleRows } from "./server-stale";
import { reflattenTreeView, retryServerTreeParent, treeAncestorIds, treeFeatureOf, treeParentLevels, treeParentsHeldOpen, treeRowHasChildren } from "./feature-slots";
import type { FollowView, SyncMemory } from "./sync-props";
import type { DataGridActions, DataGridStoreState } from "./types";
import { dataIndexAt, registerGroupLayout, viewRowOfGroupId } from "./view-rows";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const NO_PIVOT: readonly string[] = [];

type GroupActions = Pick<DataGridActions, "setGroupBy" | "toggleGroupBy" | "setPivot" | "setExpanded" | "toggleGroup" | "expandAll" | "collapseAll" | "expandToDepth" | "reveal">;

type Deps = {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  dataWrite: DataWriteContext;
  followView: FollowView;
  memory: SyncMemory;
};

/** When the cursor sat on a row that a collapse hid, the cursor and the selection move to the nearest group row that still shows. */
function anchorOnGroup(s: DataGridStoreState, view: readonly number[], tree: GroupTree, followed: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  const active = s.activeCell;
  const dataIndex = active ? dataIndexAt(s, active.row) : undefined;
  if (!active || dataIndex === undefined || viewRowOfDataIndex(view, dataIndex) !== -1) return {};
  for (const id of groupIdsOfRow(tree, dataIndex)) {
    const row = viewRowOfGroupId(view, id);
    if (row === -1) continue;
    const coord = { row, col: active.col };
    return { activeCell: coord, selection: { ...(followed.selection ?? s.selection), current: selectCell(coord).current } };
  }
  return {};
}

/** Each group row that opens, or each tree parent, with its 1-based level; group rows under closed groups count too. */
function parentLevelsOf(s: DataGridStoreState): Iterable<readonly [string, number]> {
  const tree = s.groupLayout?.tree as GroupTree | undefined;
  if (!tree) return treeParentLevels(fullViewOf(s.viewIndex)) ?? [];
  const levels: Array<readonly [string, number]> = [];
  const pending = [...tree.roots];
  for (let bucket = pending.pop(); bucket; bucket = pending.pop()) {
    if (groupRowExpandable(s, bucket.node)) levels.push([bucket.node.id, bucket.node.depth + 1]);
    // A spread overflows the call stack past about 100,000 child groups.
    if (bucket.groups) for (const child of bucket.groups) pending.push(child);
  }
  return levels;
}

export function createGroupActions({ set, get, dataWrite, followView, memory }: Deps): GroupActions {
  const patchFor = (s: DataGridStoreState, viewIndex: number[]): Partial<DataGridStoreState> => ({
    viewIndex,
    ...followView(s, viewIndex, s.visibleColumns),
    ...computeSearchMatches(s.data, s.columns, viewIndex, s.visibleColumns, s.searchText, s.cellTypes, s.searchOptions, s.locale, s.getRowId, s.dataWrite),
  });

  const regroup = (s: DataGridStoreState, groupBy: readonly string[], pivotColumnIds = s.pivotColumnIds): Partial<DataGridStoreState> => {
    const grouping = groupingOf({ ...s, groupBy, pivotColumnIds });
    const page = s.pageSize === null || s.pageControlled ? s.page : 1;
    const viewIndex = computeViewIndex(s.data, s.columns, viewSorts(s.sortMode, s.sortState), viewFilters(s.filterMode, s.filterState, s.filterJoin), s.viewIndex, s.cellTypes, viewWindowOf({ ...s, page }), s.sortLocale, grouping, s.dataWrite);
    resetDeferredRows(dataWrite);
    return { groupBy, pivotColumnIds, page, ...clearStaleRows(dataWrite), ...patchFor(s, viewIndex) };
  };

  const reopen = (s: DataGridStoreState, expanded: ExpandedState): Partial<DataGridStoreState> => {
    const tree = s.groupLayout?.tree as GroupTree | undefined;
    if (!tree) {
      const treeView = reflattenTreeView(fullViewOf(s.viewIndex), expanded);
      return treeView ? { expanded, ...patchFor(s, windowView(treeView, viewWindowOf(s), s.viewIndex)) } : { expanded };
    }
    const { viewIndex: full, layout } = flattenGroupTree(tree, expanded);
    registerGroupLayout(full, layout);
    const viewIndex = windowView(full, viewWindowOf(s), s.viewIndex);
    const patch = patchFor(s, viewIndex);
    return { expanded, ...patch, ...anchorOnGroup(s, viewIndex, tree, patch) };
  };

  // A server layout matches only the group columns it was built for, so the grid keeps them until the prop brings the new layout.
  const heldForServer = (s: DataGridStoreState) => s.groupMode === "server" && s.groupByControlled;

  const commitGroupBy = (requested: readonly string[]): void => {
    const s = get();
    const groupBy = normalizeGroupBy(requested, s.columns, (key, message) => warnGroupOnce(s.dataWrite, key, message));
    if (sameGroupBy(groupBy, requestedGroupByOf(s))) return;
    const resetPage = () => s.pageSize !== null && s.page !== 1 && s.onPageChange?.(1);
    // A pivot needs groupBy, so the last ungroup turns it off too.
    const pivotOff = groupBy.length === 0 && s.pivotColumnIds.length > 0 ? { columnIds: NO_PIVOT } : null;
    const emitPivotOff = () => pivotOff && s.onPivotChange?.(pivotOff);
    if (heldForServer(s)) {
      set({ requestedGroupBy: groupBy });
      emitAfterWrites(dataWrite, ["onGroupByChange", () => s.onGroupByChange?.(groupBy)], ["onPivotChange", emitPivotOff], ["onPageChange", resetPage]);
      return;
    }
    set((s2) => ({ ...regroup(s2, groupBy, pivotOff ? NO_PIVOT : s2.pivotColumnIds), requestedGroupBy: null }));
    memory.lastSyncInputs = { ...memory.lastSyncInputs, groupBy, ...(pivotOff ? { pivotColumnIds: NO_PIVOT } : null) };
    if (s.groupByControlled) rememberEmitted(memory.group.groupByEcho, groupBy);
    if (pivotOff && s.pivotControlled) rememberEmitted(memory.group.pivotEcho, pivotOff);
    emitAfterWrites(dataWrite, ["onGroupByChange", () => s.onGroupByChange?.(groupBy)], ["onPivotChange", emitPivotOff], ["onPageChange", resetPage]);
  };

  const commitPivot = (requested: PivotSpec | undefined): void => {
    const s = get();
    const pivotColumnIds = normalizePivot(requested, (key, message) => warnGroupOnce(s.dataWrite, key, message));
    if (sameGroupBy(pivotColumnIds, s.pivotColumnIds)) return;
    const emitted = { columnIds: pivotColumnIds };
    set((s2) => regroup(s2, s2.groupBy, pivotColumnIds));
    memory.lastSyncInputs = { ...memory.lastSyncInputs, pivotColumnIds };
    if (s.pivotControlled) rememberEmitted(memory.group.pivotEcho, emitted);
    emitAfterWrites(dataWrite, ["onPivotChange", () => s.onPivotChange?.(emitted)], ["onPageChange", () => s.pageSize !== null && s.page !== 1 && s.onPageChange?.(1)]);
  };

  const commitExpanded = (requested: ExpandedState): void => {
    const s = get();
    const normalized = normalizeExpanded(requested);
    const expanded = s.groupMode === "server" && normalized.mode === "expanded" ? COLLAPSED : normalized;
    if (process.env.NODE_ENV !== "production" && expanded !== normalized) warnGroupOnce(s.dataWrite, "server expand all", 'expanded mode "expanded" is not available under groupMode="server", so the grid keeps every group collapsed. Open a group with toggleGroup(id), or pass mode "collapsed" with the open group ids.');
    if (sameExpanded(expanded, s.expanded)) return;
    set((s2) => reopen(s2, expanded));
    memory.lastSyncInputs = { ...memory.lastSyncInputs, expanded };
    if (s.expandedControlled) rememberEmitted(memory.group.expandedEcho, expanded);
    emitAfterWrites(dataWrite, ["onExpandedChange", () => s.onExpandedChange?.(expanded)]);
  };

  return {
    setGroupBy: commitGroupBy,
    toggleGroupBy(columnId) {
      const groupBy = requestedGroupByOf(get());
      commitGroupBy(groupBy.includes(columnId) ? groupBy.filter((id) => id !== columnId) : [...groupBy, columnId]);
    },
    setPivot: commitPivot,
    setExpanded: commitExpanded,
    toggleGroup(groupId) {
      const s = get();
      const node = s.groupLayout?.rows.find((row) => row.id === groupId);
      if (s.pivot && !(node && groupRowExpandable(s, node))) return;
      if (!node && (treeRowHasChildren(fullViewOf(s.viewIndex), groupId) === false || retryServerTreeParent(fullViewOf(s.viewIndex), groupId))) return;
      const opens = !expandedTest(s.expanded)(groupId);
      const next = toggleExpanded(s.expanded, groupId);
      if (next === s.expanded) {
        if (opens) set(tooManyOpenAnnouncement);
        return;
      }
      commitExpanded(next);
      // A held-open tree parent shows no change to announce.
      if (!node) {
        const after = get();
        const full = fullViewOf(after.viewIndex);
        const announced = treeParentsHeldOpen(s) ? null : (treeFeatureOf(full)?.treeToggleAnnouncement(after, full, groupId, opens) ?? null);
        if (announced) set({ liveAnnouncement: announced });
        return;
      }
      set((s2) => ({ liveAnnouncement: nextAnnouncement(s2.liveAnnouncement, opens ? "groupExpanded" : "groupCollapsed", node.count, false, groupAnnouncementLabel(s2, node)) }));
    },
    expandAll() {
      if (get().groupMode === "server") return { ok: false, reason: "server-groups" };
      commitExpanded(EXPANDED);
      return { ok: true };
    },
    collapseAll() {
      commitExpanded(COLLAPSED);
      return { ok: true };
    },
    expandToDepth(depth) {
      const s = get();
      if (s.groupMode === "server") {
        if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "server expand to depth", 'expandToDepth is not available under groupMode="server", because server groups and server trees open one parent at a time. Open a parent with toggleGroup(id).');
        return { ok: false, reason: "server-groups" };
      }
      if (depth !== Infinity && (!Number.isInteger(depth) || depth < 0)) {
        if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "expand to depth", `expandToDepth takes a whole number from 0, or Infinity; got ${depth}`);
        return { ok: false, reason: "invalid" };
      }
      const next = depth === Infinity ? EXPANDED : depthExpandedState(parentLevelsOf(s), depth);
      if (next) {
        commitExpanded(next);
        return { ok: true };
      }
      if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "expand to depth cap", `expandToDepth(${depth}) needs more than 10,000 ids in the expanded state, so the grid keeps the open rows. Pass a smaller depth, or filter the rows first.`);
      set(tooManyOpenAnnouncement);
      return { ok: false, reason: "limit" };
    },
    reveal(rowId) {
      const s = get();
      const isOpen = expandedTest(s.expanded);
      let next = s.expanded;
      for (const id of treeAncestorIds(fullViewOf(s.viewIndex), rowId) ?? []) if (!isOpen(id)) next = toggleExpanded(next, id);
      if (next !== s.expanded) commitExpanded(next);
    },
  };
}
