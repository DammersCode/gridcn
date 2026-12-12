import type { StoreApi } from "zustand/vanilla";
import type { ExpandedState, PivotSpec } from "../group-types";
import { selectCell } from "../selection";
import { flattenGroupTree, groupIdsOfRow, type GroupTree } from "../sort-filter/build-group-view";
import { computeSearchMatches, fullViewOf, viewWindowOf, windowView } from "./compute";
import { emitAfterWrites, viewIndexOf, type DataWriteContext } from "./data-write-core";
import { resetDeferredRows } from "./deferred-rows";
import { groupAnnouncementLabel, nextAnnouncement, tooManyOpenAnnouncement } from "./announcements";
import { EXPANDED, COLLAPSED, badDepthMessage, expandedTest, laidRuleOf, normalizeExpanded, normalizeGroupBy, sameExpanded, sameGroupBy, toggleExpanded } from "./group-state";
import { groupRowExpandable } from "./group-positions";
import { EXPANDED_CUT_MESSAGE, normalizePivot, rememberEmitted, requestedGroupByOf } from "./group-sync";
import { warnerOf, warnGroupOnce } from "./group-view";
import { viewRowOfDataIndex } from "./row-index";
import { clearStaleRows } from "./server-stale";
import { specPageReset } from "./page-reset";
import { reflattenTreeView, retryServerTreeParent, treeAncestorIds, treeFeatureOf, treeParentsHeldOpen, treeRowHasChildren, treeRowOf } from "./feature-slots";
import type { FollowView, SyncMemory } from "./sync-props";
import type { DataGridActions, DataGridStoreState } from "./types";
import { dataIndexAt, registerGroupLayout, viewRowOfGroupId } from "./view-rows";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const NO_PIVOT: readonly string[] = [];

// setPivot takes both forms in one signature, so the lazy wrapper forwards it without picking an overload
type GroupActions = Pick<DataGridActions, "setGroupBy" | "toggleGroupBy" | "setExpanded" | "toggleGroup" | "expandAll" | "collapseAll" | "expandToDepth" | "reveal"> & { setPivot(next: PivotSpec | undefined): void };

type Deps = {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  dataWrite: DataWriteContext;
  followView: FollowView;
  memory: SyncMemory;
  pageReset: { armed: boolean };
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

/** Whether the group row or tree parent `id` is open, read at its level and with its row. */
function isOpenNow(s: DataGridStoreState, id: string): boolean {
  const isOpen = expandedTest(s.expanded, laidRuleOf(s.expandedRule));
  const node = s.groupLayout?.rows.find((row) => row.id === id);
  if (node) return isOpen(id, node.depth + 1);
  const at = treeRowOf(fullViewOf(s.viewIndex), id);
  return isOpen(id, at?.level ?? 1, at ? s.data[at.dataIndex] : undefined);
}

export function createGroupActions({ set, get, dataWrite, followView, memory, pageReset }: Deps): GroupActions {
  const patchFor = (s: DataGridStoreState, viewIndex: number[]): Partial<DataGridStoreState> => ({
    viewIndex,
    ...followView(s, viewIndex, s.visibleColumns),
    ...computeSearchMatches(s, { viewIndex }),
  });

  const regroup = (s: DataGridStoreState, pages: ReturnType<typeof specPageReset>, groupBy: readonly string[], pivotColumnIds = s.pivotColumnIds): Partial<DataGridStoreState> => {
    const page = pages.pageOf(s);
    const viewIndex = viewIndexOf({ ...s, groupBy, pivotColumnIds, page });
    resetDeferredRows(dataWrite);
    return { groupBy, pivotColumnIds, page, ...clearStaleRows(dataWrite), ...patchFor(s, viewIndex) };
  };

  const reopen = (s: DataGridStoreState, expanded: ExpandedState): Partial<DataGridStoreState> => {
    const tree = s.groupLayout?.tree as GroupTree | undefined; // the layout holds its tree row-erased; GroupTree is its shape
    if (!tree) {
      const treeView = reflattenTreeView(fullViewOf(s.viewIndex), expandedTest(expanded, laidRuleOf(s.expandedRule)));
      return treeView ? { expanded, ...patchFor(s, windowView(treeView, viewWindowOf(s), s.viewIndex)) } : { expanded };
    }
    const { viewIndex: full, layout } = flattenGroupTree(tree, expandedTest(expanded, laidRuleOf(s.expandedRule)));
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
    const pages = specPageReset(pageReset, s);
    // A pivot needs groupBy, so the last ungroup turns it off too.
    const pivotOff = groupBy.length === 0 && s.pivotColumnIds.length > 0 ? { columnIds: NO_PIVOT } : null;
    const emitPivotOff = () => pivotOff && s.onPivotChange?.(pivotOff);
    if (heldForServer(s)) {
      set({ requestedGroupBy: groupBy });
      // An uncontrolled page resets, and reports it, when the prop brings the new groupBy; a controlled one is asked now.
      emitAfterWrites(dataWrite, ["onGroupByChange", () => s.onGroupByChange?.(groupBy)], ["onPivotChange", emitPivotOff], ...(s.pageControlled ? [pages.emit] : []));
      return;
    }
    set((s2) => ({ ...regroup(s2, pages, groupBy, pivotOff ? NO_PIVOT : s2.pivotColumnIds), requestedGroupBy: null }));
    memory.lastSyncInputs = { ...memory.lastSyncInputs, groupBy, ...(pivotOff ? { pivotColumnIds: NO_PIVOT } : null) };
    if (s.groupByControlled) rememberEmitted(memory.group.groupByEcho, groupBy);
    if (pivotOff && s.pivotControlled) rememberEmitted(memory.group.pivotEcho, pivotOff);
    emitAfterWrites(dataWrite, ["onGroupByChange", () => s.onGroupByChange?.(groupBy)], ["onPivotChange", emitPivotOff], pages.emit);
  };

  const commitPivot = (requested: PivotSpec | undefined): void => {
    const s = get();
    if (process.env.NODE_ENV !== "production" && requested === undefined) warnGroupOnce(s.dataWrite, "pivot undefined", "`setPivot(undefined)` is deprecated: use `setPivot({ columnIds: [] })` to turn the pivot off.");
    const pivotColumnIds = normalizePivot(requested, (key, message) => warnGroupOnce(s.dataWrite, key, message));
    if (sameGroupBy(pivotColumnIds, s.pivotColumnIds)) return;
    const emitted = { columnIds: pivotColumnIds };
    const pages = specPageReset(pageReset, s);
    set((s2) => regroup(s2, pages, s2.groupBy, pivotColumnIds));
    memory.lastSyncInputs = { ...memory.lastSyncInputs, pivotColumnIds };
    if (s.pivotControlled) rememberEmitted(memory.group.pivotEcho, emitted);
    emitAfterWrites(dataWrite, ["onPivotChange", () => s.onPivotChange?.(emitted)], pages.emit);
  };

  const commitExpanded = (requested: ExpandedState): void => {
    const s = get();
    const normalized = normalizeExpanded(requested, () => process.env.NODE_ENV !== "production" && warnGroupOnce(s.dataWrite, "expanded cut", EXPANDED_CUT_MESSAGE), (depth) => process.env.NODE_ENV !== "production" && warnerOf(memory)("expanded depth", badDepthMessage(depth)));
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
      const opens = !isOpenNow(s, groupId);
      const next = toggleExpanded(s.expanded, groupId);
      if (next === s.expanded) {
        if (!opens) return;
        set(tooManyOpenAnnouncement);
        if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "expanded full", 'expanded holds 10,000 group ids, so toggleGroup opened nothing. Close groups first, or use mode "expanded" and list the closed groups.');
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
      if (depth !== Infinity && (!Number.isInteger(depth) || depth < 0)) {
        if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "expand to depth", `expandToDepth takes a whole number from 0, or Infinity; got ${depth}`);
        return { ok: false, reason: "invalid" };
      }
      if (depth === Infinity && s.groupMode === "server") {
        if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "server expand to depth", 'expandToDepth(Infinity) is not available under groupMode="server", because Infinity sets mode "expanded", which a server grid keeps collapsed as it does for expandAll(). Pass a whole number, such as the number of levels.');
        return { ok: false, reason: "server-groups" };
      }
      commitExpanded(depth === Infinity ? EXPANDED : { mode: "depth", depth, ids: [] });
      return { ok: true };
    },
    reveal(rowId) {
      const s = get();
      let next = s.expanded;
      let refused = false;
      for (const id of treeAncestorIds(fullViewOf(s.viewIndex), rowId) ?? []) {
        if (isOpenNow(s, id)) continue;
        const opened = toggleExpanded(next, id);
        if (opened === next) refused = true;
        next = opened;
      }
      if (next !== s.expanded) commitExpanded(next);
      if (!refused) return;
      set(tooManyOpenAnnouncement);
      if (process.env.NODE_ENV !== "production") warnGroupOnce(s.dataWrite, "reveal full", 'expanded holds 10,000 group ids, so reveal could not open every parent of the row. Close groups first, or use mode "expanded" and list the closed groups.');
    },
  };
}
