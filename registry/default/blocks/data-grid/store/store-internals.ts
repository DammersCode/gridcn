import { CompactSelection } from "../selection/compact-selection";
import { emptySelection, extendSelection, isSelectionEmpty, type ExtendDirection } from "../selection";
import { clampColumnWidth } from "../columns/resolve-column-width";
import { clampIndex, selectCellOf } from "./compute";
import { stepColumn, stepRangeEdge } from "./group-positions";
import { NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import { withoutGeneratedWidths } from "./pivot-view";
import { claimPluginAttachments, mergePluginCommands, mergePluginKeymaps, pluginsListEqual, resolvePluginsList } from "./plugins";
import { rowGestureAt } from "./row-gestures";
import { cancelSearchScan } from "./search-after-write";
import { withoutMissingFeatures } from "./feature-slots";
import { pruneFlashingCells, type createFlashCells } from "./flash-cells";
import type { StoreKit } from "./store-kit";
import type { createSyncPhase } from "./sync-props";
import type { DataGridInternalActions } from "./types";

type MoveOptions = Parameters<DataGridInternalActions["_moveActiveCell"]>[1];

function moveActiveCell({ set, get }: StoreKit, d: Parameters<DataGridInternalActions["_moveActiveCell"]>[0], opts: MoveOptions): void {
  const s = get();
  const active = s.activeCell ?? { col: 0, row: 0 };
  if (opts?.extend && s.enableRangeSelection) {
    // Grow from the anchor's far edge; the anchor stays put for the whole extend gesture.
    const direction: ExtendDirection = d.dy < 0 ? "up" : d.dy > 0 ? "down" : d.dx < 0 ? "left" : "right";
    const selection = extendSelection(s.selection.current ? s.selection : selectCellOf(s, active), direction, {
      rowCount: s.viewIndex.length,
      colCount: s.visibleColumns.length,
      stepCol: (col, dx, row) => stepRangeEdge(s, row, col, dx),
    });
    const edge = selection.current?.range;
    set({
      selection,
      lastHighlightedRow: edge ? (d.dy < 0 ? edge.y : edge.y + edge.height - 1) : active.row,
      lastHighlightedCol: edge ? (d.dx < 0 ? edge.x : edge.x + edge.width - 1) : active.col,
    });
    return;
  }
  const next = { col: stepColumn(s, active.row, active.col, d.dx), row: clampIndex(active.row + d.dy, Math.max(0, s.viewIndex.length - 1)) };
  if (opts?.retain) set({ activeCell: next, lastHighlightedRow: next.row, lastHighlightedCol: next.col });
  else set({ activeCell: next, selection: selectCellOf(s, next), lastHighlightedRow: next.row, lastHighlightedCol: next.col });
}

type SelectionInternals = Pick<DataGridInternalActions, "_armRowDragAnchor" | "_cancelSelection" | "_moveActiveCell">;

/** The selection seams of the pointer and keyboard handlers. */
export function createSelectionInternals(kit: StoreKit): SelectionInternals {
  const { set, get, gates, edits } = kit;
  return {
    _armRowDragAnchor(index) {
      const s = get();
      if (!s.enableRowSelection) return;
      const base = CompactSelection.adopt(s.selection.rows);
      set({ lastHighlightedRow: index, rowRangeGesture: rowGestureAt(s, s.selection, index, base, !base.hasIndex(index)) });
    },
    _cancelSelection() {
      const s = get();
      if (edits.slot.run) gates.abortRun(edits.slot.run, "cancelled");
      gates.abort(["processPaste", "validate"], "cancelled");
      if (isSelectionEmpty(s.selection) && s.hiddenCheckedRowIds.size === 0 && !s.allMatching && !s.treeChecks) return;
      set({
        selection: emptySelection(),
        ...kit.announceChecked(s, { selection: emptySelection(), ...NO_REMEMBERED_ROWS }),
        ...NO_REMEMBERED_ROWS,
        rowRangeGesture: null,
      });
    },
    _moveActiveCell: (d, opts) => moveActiveCell(kit, d, opts),
  };
}

function syncPluginClaims({ set, get, api, memory, pluginWarnOnce }: StoreKit): void {
  const list = memory.lastPluginsProp;
  if (memory.releasePluginClaims && pluginsListEqual(list, memory.claimedPlugins)) return;
  memory.releasePluginClaims?.();
  const claim = claimPluginAttachments(list ?? [], api, pluginWarnOnce);
  memory.releasePluginClaims = claim.release;
  memory.claimedPlugins = list;
  const resolved = resolvePluginsList(claim.kept, api, pluginWarnOnce);
  if (pluginsListEqual(resolved.list, get().plugins.list)) return;
  set({
    plugins: resolved,
    keymap: mergePluginKeymaps(resolved.list, memory.lastKeymapProp, pluginWarnOnce, memory.lastCommandsProp),
    commands: mergePluginCommands(resolved.list, memory.lastCommandsProp ?? undefined, pluginWarnOnce),
  });
}

type LifecycleInternals = Pick<
  DataGridInternalActions,
  "_syncConfig" | "_syncProps" | "_syncPluginClaims" | "_releasePluginClaims" | "_armWrites" | "_disposeWrites" | "_gates" | "_armResultsAnnouncement" | "_pruneFlashingCells"
>;

/** The provider seams: the prop syncs, the plugin claims, and the arm and dispose of the writes. */
export function createLifecycleInternals(kit: StoreKit, syncPhase: ReturnType<typeof createSyncPhase>, flashes: ReturnType<typeof createFlashCells>): LifecycleInternals {
  const { rawInit, warnStoreOnce, memory, dataWrite, gates } = kit;
  return {
    _syncConfig: (props) => syncPhase.syncConfig(withoutMissingFeatures(props, rawInit, warnStoreOnce)),
    _syncProps: (props) => syncPhase.syncProps(withoutMissingFeatures(props, rawInit, warnStoreOnce)),
    _syncPluginClaims: () => syncPluginClaims(kit),
    _releasePluginClaims() {
      memory.releasePluginClaims?.();
      memory.releasePluginClaims = null;
    },
    _armWrites() {
      dataWrite.disposed = false;
    },
    _disposeWrites() {
      dataWrite.disposed = true;
      dataWrite.frame.cancel();
      cancelSearchScan(dataWrite);
      dataWrite.abortConflicts?.();
      gates.abort();
      flashes.dispose();
    },
    _gates: () => gates,
    _armResultsAnnouncement() {
      kit.results.armed = true;
    },
    _pruneFlashingCells: (keptViewRows) => pruneFlashingCells(kit, keptViewRows),
  };
}

type Registrations = Pick<DataGridInternalActions, "_registerScrollToCell" | "_registerFocus" | "_registerRunShortcut" | "_registerFocusSearch" | "_registerMeasureFonts" | "_setPivotWidths">;

/** The seams the mounted grid registers its DOM handlers through, and the pivot widths it measured. */
export function createRegistrations({ set, get }: StoreKit): Registrations {
  return {
    _registerScrollToCell: (impl) => set({ scrollToCellImpl: impl }),
    _registerFocus: (impl) => set({ focusImpl: impl }),
    _registerRunShortcut: (impl) => set({ runShortcutImpl: impl }),
    _registerFocusSearch(impl) {
      set({ focusSearchImpl: impl });
      return () => {
        if (get().focusSearchImpl === impl) set({ focusSearchImpl: null });
      };
    },
    _registerMeasureFonts: (impl) => set({ measureFonts: impl }),
    _setPivotWidths(widths, { resetOthers = false } = {}) {
      const s = get();
      const next: Record<string, number> = { ...(resetOthers ? withoutGeneratedWidths(s.columnWidths, s.columns) : s.columnWidths) };
      const pending = new Map<string, number>();
      for (const [id, width] of Object.entries(widths)) {
        const column = s.pivot?.columns.find((c) => c.id === id);
        if (column) next[id] = clampColumnWidth(column, width);
        else pending.set(id, width);
      }
      const changed = Object.keys(next).length !== Object.keys(s.columnWidths).length || Object.keys(next).some((id) => next[id] !== s.columnWidths[id]);
      if (changed) set({ columnWidths: next });
      return pending;
    },
  };
}
