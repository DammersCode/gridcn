import type { ViewCoord } from "../types";
import { collectPasteCandidates, settleCandidateValues } from "../clipboard/paste-candidates";
import { resolveBulkWrites } from "../validation/validate-batch";
import { withAppendedRows } from "./commit";
import { selectCellOf } from "./compute";
import { GateRun } from "./gate-signal";
import { getInternalActions } from "./internal-actions";
import { createSpareRows } from "./spare-row";
import { isSpareRow, lastCursorRow } from "./spare-row-view";
import { blankColumnCount, isBlankColumn } from "./blank-columns";
import type { StoreKit } from "./store-kit";
import type { DataGridInternalActions, DataGridStoreState } from "./types";
import { reportCallbackError } from "./write-ack";
import { gestureRefusal } from "./write-refusal";

type BlankWrite = NonNullable<DataGridStoreState["blankWrites"]>[number];
type Refused = { message: string | null };

let sessions = 0;

/** Opens the text editor on a blank column; its commit asks the app for the column. */
export function startBlankEdit({ get, set }: StoreKit, coord: ViewCoord, initialText = "", error: string | null = null): void {
  const s = get();
  if (gestureRefusal(s) !== null || !isBlankColumn(s, coord.col) || (coord.row >= s.viewIndex.length && !isSpareRow(s, coord.row))) return;
  s.scrollToCellImpl?.(coord);
  set({ blankEdit: { coord, initialText, error, session: ++sessions }, activeCell: coord, selection: selectCellOf(s, coord) });
}

/** The view row that a queued write lands on: its row, or the first blank row when a row that this queue did not make took its place. */
function landingRow(s: DataGridStoreState, write: BlankWrite, madeRows: ReadonlySet<string>): number {
  if (!write.blankRow || write.coord.row >= s.viewIndex.length) return write.coord.row;
  const dataIndex = s.viewIndex[write.coord.row] ?? -1;
  const row = s.data[dataIndex];
  return row !== undefined && madeRows.has(s.getRowId(row, dataIndex)) ? write.coord.row : s.viewIndex.length;
}

/** Resolves when `ready` holds. */
function when({ get, api }: StoreKit, ready: (s: DataGridStoreState) => boolean): Promise<void> {
  if (ready(get())) return Promise.resolve();
  return new Promise((resolve) => {
    const off = api.subscribe((s) => {
      if (!ready(s)) return;
      off();
      resolve();
    });
  });
}

/** Writes `write` as one change with the rows it needs, the cursor left where the user has it; answers why when the value was refused. */
async function landWrite(kit: StoreKit, write: BlankWrite, madeRows: Set<string>): Promise<Refused | null> {
  const { get, set } = kit;
  const missing = write.coord.col + 1 - get().visibleColumns.length;
  if (missing > 0 && (await getInternalActions(kit.api)._growColumns(missing)).length < missing) return { message: get().labels.columnActions.failed };
  const columnId = get().visibleColumns[write.coord.col]?.id;
  // rows can arrive while the rows and the schema answer, so a changed row count starts over
  for (let round = 0; round < 5; round++) {
    const s = get();
    if (gestureRefusal(s) !== null) return { message: null };
    const row = landingRow(s, write, madeRows);
    const run = new GateRun("createRow", (now) => gestureRefusal(now) !== null);
    const created = row < s.viewIndex.length ? [] : createSpareRows(s, row - s.viewIndex.length + 1, "spare", run);
    if (created === null) return { message: null };
    const appended = await Promise.all(created);
    if (appended.some((made) => made == null)) return { message: null };
    // the paste hook of the app is for pasted cells
    const grown = { ...withAppendedRows(s, appended), processCellFromClipboard: undefined };
    const { candidates } = collectPasteCandidates(grown, [[write.text]], { row, col: grown.visibleColumns.findIndex((column) => column.id === columnId) });
    const { writes, rejected, warnings } = await resolveBulkWrites(await settleCandidateValues(candidates), grown);
    const now = get();
    if (now.data.length !== s.data.length || now.viewIndex.length !== s.viewIndex.length) continue;
    if (writes.length === 0) return { message: rejected[0]?.message ?? null };
    const { activeCell, selection } = now;
    now.actions.applyCellUpdates(writes, { source: "edit", rejected, warnings, appended: appended.length > 0 ? appended : undefined });
    appended.forEach((made, i) => madeRows.add(s.getRowId(made, s.data.length + i)));
    set({ activeCell, selection });
    return null;
  }
  return { message: null };
}

type BlankWriteActions = Pick<DataGridInternalActions, "_commitBlankEdit" | "_cancelBlankEdit">;

/** The commit of the blank column editor: writes run one after the other, so a second one never asks twice for the same column or row. */
export function createBlankWrites(kit: StoreKit): BlankWriteActions {
  const { get, set } = kit;
  const madeRows = new Set<string>();
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    for (let write = get().blankWrites[0]; write; write = get().blankWrites[0]) {
      const current = write;
      let refused: Refused | null;
      try {
        refused = await landWrite(kit, current, madeRows);
      } catch (error) {
        reportCallbackError("a write into a blank column failed:", error);
        refused = { message: null };
      }
      if (refused) {
        // the text comes back once the user has no other editor open
        await when(kit, (s) => s.editing === null && s.blankEdit === null);
      }
      set({ blankWrites: get().blankWrites.filter((queued) => queued !== current) });
      if (refused) reopen(kit, current, refused);
    }
    madeRows.clear();
    running = false;
  };
  return {
    _commitBlankEdit(text, movement) {
      const s = get();
      const edit = s.blankEdit;
      if (!edit) return;
      const stayed = s.activeCell?.row === edit.coord.row && s.activeCell.col === edit.coord.col;
      const target = {
        row: Math.max(0, Math.min(lastCursorRow(s), edit.coord.row + (movement?.dy ?? 0))),
        col: Math.max(0, Math.min(s.visibleColumns.length + blankColumnCount(s) - 1, edit.coord.col + (movement?.dx ?? 0))),
      };
      set({
        blankEdit: null,
        ...(stayed && movement ? { activeCell: target, selection: selectCellOf(s, target) } : {}),
        ...(text === "" ? {} : { blankWrites: [...s.blankWrites, { coord: edit.coord, text, blankRow: edit.coord.row >= s.viewIndex.length }] }),
      });
      if (text !== "") void run();
    },
    _cancelBlankEdit() {
      if (get().blankEdit) set({ blankEdit: null });
    },
  };
}

/** Gives a refused text back in an open editor: on the new column when it exists, else on the blank one. */
function reopen(kit: StoreKit, { coord, text }: BlankWrite, { message }: Refused): void {
  const { get, set, api } = kit;
  const s = get();
  if (gestureRefusal(s) !== null) return;
  if (coord.col >= s.visibleColumns.length) return startBlankEdit(kit, coord, text, message);
  s.actions.startEditingAt(coord, text);
  if (message !== null && get().editing) getInternalActions(api)._setEditingError(message);
  else if (get().editing === null) set({ activeCell: coord });
}
