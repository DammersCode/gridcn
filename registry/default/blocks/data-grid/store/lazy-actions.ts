import type { createWarnOnce } from "../is-dev";
import type { createCheckActions } from "./check-actions";
import type { DataWriteActions } from "./data-write";
import type { createGroupActions } from "./group-actions";
import type { createSearchActions } from "./search-actions";
import { warnRenamed } from "./renamed-names";
import type { createStreamQueue } from "./stream-queue";
import type { DataGridActions, DataGridInternalActions } from "./types";

/** `make()` on the first call, the same value after. */
export function buildOnce<T>(make: () => T): () => T {
  let built: { value: T } | undefined;
  return () => (built ??= { value: make() }).value;
}

type WriteSeams = Pick<DataGridInternalActions, "_deleteCellsById" | "_skipRowAction" | "_commitCellEdit" | "_closeCellEdit" | "_commitChange" | "_applyCellUpdates" | "_addSpareRow">;
/** The public write actions: the write cluster without its internal seams, plus `commitEditing`. */
type PublicWriteActions = Omit<DataWriteActions, keyof WriteSeams | "_commitActivation"> & Pick<DataGridActions, "commitEditing" | "commitCellEdit">;

/** The stream queue step that `updateCells` hands its verdict to. */
type HoldUpdates = ReturnType<typeof createStreamQueue>["hold"];

/** Write actions that build the write cluster on their first call; `updateCells` hands its result to `hold`. */
export function lazyWriteActions(writes: () => DataWriteActions, hold: HoldUpdates, warnOnce: ReturnType<typeof createWarnOnce>): { actions: PublicWriteActions; seams: WriteSeams } {
  return {
    actions: {
      commitCellValue: (...args) => writes().commitCellValue(...args),
      commitCellValueAt: (...args) => writes().commitCellValueAt(...args),
      deleteSelection: (...args) => writes().deleteSelection(...args),
      applyCellUpdates: (...args) => writes().applyCellUpdates(...args),
      updateCells: (patches, options) => hold(patches, options, writes().updateCells(patches, options)),
      updateRows: (...args) => writes().updateRows(...args),
      editRows: (...args) => writes().editRows(...args),
      reconcileView: (...args) => writes().reconcileView(...args),
      insertRow: (...args) => writes().insertRow(...args),
      insertRows: (...args) => writes().insertRows(...args),
      insertRowsAt: (...args) => writes().insertRowsAt(...args),
      deleteRows: (...args) => writes().deleteRows(...args),
      deleteRowsAt: (...args) => writes().deleteRowsAt(...args),
      duplicateRows: (...args) => writes().duplicateRows(...args),
      duplicateRowsAt: (...args) => writes().duplicateRowsAt(...args),
      reorderRows: (...args) => writes().reorderRows(...args),
      moveRowsAt: (...args) => writes().moveRowsAt(...args),
      moveRowsBy: (...args) => writes().moveRowsBy(...args),
      moveRows: (...args) => writes().moveRows(...args),
      commitChange: (...args) => writes().commitChange(...args),
      clearSaveStatus: (...args) => writes().clearSaveStatus(...args),
      replaceRowId: (...args) => writes().replaceRowId(...args),
      replaceRowIds: (...args) => writes().replaceRowIds(...args),
      commitEditing: (value, movement) => writes()._commitCellEdit(value, movement),
      commitCellEdit(value, movement) {
        warnRenamed(warnOnce, "commitCellEdit", "commitEditing");
        writes()._commitCellEdit(value, movement);
      },
    },
    seams: {
      _deleteCellsById: (...args) => writes()._deleteCellsById(...args),
      _skipRowAction: (...args) => writes()._skipRowAction(...args),
      _commitCellEdit: (...args) => writes()._commitCellEdit(...args),
      _closeCellEdit: (...args) => writes()._closeCellEdit(...args),
      _commitChange: (...args) => writes()._commitChange(...args),
      _applyCellUpdates: (...args) => writes()._applyCellUpdates(...args),
      _addSpareRow: () => writes()._addSpareRow(),
    },
  };
}

/** Check actions that build their factory on the first call. */
export function lazyCheckActions(checks: () => ReturnType<typeof createCheckActions>): { actions: Omit<ReturnType<typeof createCheckActions>, "_checkRowRangeAt">; seams: Pick<DataGridInternalActions, "_checkRowRangeAt"> } {
  return { actions: lazyPublicCheckActions(checks), seams: { _checkRowRangeAt: (...args) => checks()._checkRowRangeAt(...args) } };
}

function lazyPublicCheckActions(checks: () => ReturnType<typeof createCheckActions>): Omit<ReturnType<typeof createCheckActions>, "_checkRowRangeAt"> {
  return {
    setRowChecked: (...args) => checks().setRowChecked(...args),
    setRowCheckedAt: (...args) => checks().setRowCheckedAt(...args),
    setAllRowsChecked: (...args) => checks().setAllRowsChecked(...args),
    selectAllMatching: (...args) => checks().selectAllMatching(...args),
  };
}

/** Group and pivot actions that build their factory on the first call. */
export function lazyGroupActions(groups: () => ReturnType<typeof createGroupActions>): ReturnType<typeof createGroupActions> {
  return {
    setGroupBy: (...args) => groups().setGroupBy(...args),
    toggleGroupBy: (...args) => groups().toggleGroupBy(...args),
    setPivot: (...args) => groups().setPivot(...args),
    setExpanded: (...args) => groups().setExpanded(...args),
    toggleGroup: (...args) => groups().toggleGroup(...args),
    expandAll: (...args) => groups().expandAll(...args),
    collapseAll: (...args) => groups().collapseAll(...args),
    expandToDepth: (...args) => groups().expandToDepth(...args),
    reveal: (...args) => groups().reveal(...args),
  };
}

/** The search actions that build their factory on the first call. */
export function lazySearchActions(searches: () => ReturnType<typeof createSearchActions>, warnOnce: ReturnType<typeof createWarnOnce>): Pick<DataGridActions, "setSearchText" | "setSearch"> {
  return {
    setSearchText: (...args) => searches().setSearchText(...args),
    setSearch(...args) {
      warnRenamed(warnOnce, "setSearch", "setSearchText");
      searches().setSearchText(...args);
    },
  };
}
