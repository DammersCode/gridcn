import type { ViewCoord } from "../types";
import { collectPasteCandidates, settleCandidateValues } from "../clipboard/paste-candidates";
import { resolveBulkWrites } from "../validation/validate-batch";
import { getCellValue, setCellValue } from "../columns/column-helpers";
import type { CellErrorEntry } from "./action-types";
import { withAppendedRows } from "./commit";
import { rowIdAtViewRow, selectCellOf } from "./compute";
import { isThenable } from "./async-gate";
import { emitGridError } from "./grid-error";
import { getInternalActions } from "./internal-actions";
import { createSpareRows } from "./spare-row";
import { isSpareRow, lastCursorRow } from "./spare-row-view";
import { blankColumnCount, isBlankColumn, viewRowOfId } from "./blank-columns";
import type { StoreKit } from "./store-kit";
import type { DataGridInternalActions, DataGridStoreState } from "./types";
import { reportCallbackError } from "./write-ack";
import { gestureRefusal } from "./write-refusal";

type BlankWrite = DataGridStoreState["blankWrites"][number];
type Refused = { message: string | null };

let sessions = 0;
let writeIds = 0;

/** Opens the text editor on a blank column; its commit asks the app for the column. */
export function startBlankEdit({ get, set }: StoreKit, coord: ViewCoord, initialText = "", error: string | null = null): void {
  const s = get();
  if (gestureRefusal(s) !== null || !isBlankColumn(s, coord.col) || (coord.row >= s.viewIndex.length && !isSpareRow(s, coord.row))) return;
  const rowId = coord.row < s.viewIndex.length ? rowIdAtViewRow(s, coord.row) : null;
  // a row that is not loaded has no id to write to
  if (rowId === undefined) return;
  s.scrollToCellImpl?.(coord);
  set({ blankEdit: { coord, rowId, columnId: null, initialText, error, session: ++sessions }, activeCell: coord, selection: selectCellOf(s, coord) });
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

/** Asks the app for the columns up to the write; `false` when the write got none. */
async function askForColumns({ get, api }: StoreKit, id: number): Promise<boolean> {
  const queued = () => get().blankWrites.find((write) => write.id === id);
  await getInternalActions(api)._growColumns(() => {
    const write = queued();
    return write?.columnId === null ? write.coord.col + 1 - get().visibleColumns.length : 0;
  });
  return queued()?.columnId !== null;
}

/** Rows of `createRow` for the blank rows up to a write; `null` when it failed, timed out, or the grid turned read-only. */
async function makeRows({ gates }: StoreKit, s: DataGridStoreState, count: number): Promise<readonly unknown[] | null> {
  const run = gates.begin("createRow", (now) => gestureRefusal(now) !== null);
  const created = createSpareRows(s, count, "spare", run);
  if (created === null || !created.some(isThenable)) return created;
  gates.hold(run);
  const aborted = new Promise<null>((resolve) => run.signal.addEventListener("abort", () => resolve(null), { once: true }));
  try {
    return await Promise.race([aborted, Promise.all(created)]);
  } finally {
    gates.settle(run);
  }
}

const dataIndexOfRow = (s: DataGridStoreState, rowId: string): number | undefined => s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, rowId);

/** The text of `write` as an accepted value of its column, or why it was refused. The write goes to the last row of `appended`, or to its own row. */
async function acceptText(s: DataGridStoreState, write: BlankWrite, appended: readonly unknown[]): Promise<{ value: unknown; warnings: CellErrorEntry[] } | Refused> {
  const grown = withAppendedRows(s, appended);
  const dataIndex = write.rowId === null ? grown.data.length - 1 : dataIndexOfRow(s, write.rowId);
  const column = s.columns.find((candidate) => candidate.id === write.columnId);
  if (dataIndex === undefined || !column) return { message: null };
  // one cell in view, so a hidden row or column is written too; the paste hook of the app is for pasted cells
  const single = { ...grown, viewIndex: [dataIndex], visibleColumns: [column], processCellFromClipboard: undefined };
  const { candidates } = collectPasteCandidates(single, [[write.text]], { row: 0, col: 0 });
  if (candidates.length === 0) return { message: s.labels.columnActions.failed };
  const { writes, rejected, warnings } = await resolveBulkWrites(await settleCandidateValues(candidates), single);
  const accepted = writes[0];
  return accepted ? { value: accepted.value, warnings } : { message: rejected[0]?.message ?? null };
}

/** The rows a write still needs below the last one. */
const missingRows = (s: DataGridStoreState, write: BlankWrite): number => (write.rowId === null ? write.coord.row - s.viewIndex.length + 1 : 0);

/** Whether the row and the column a write names are still there. */
const targetExists = (s: DataGridStoreState, { rowId, columnId }: BlankWrite): boolean => s.columns.some(({ id }) => id === columnId) && (rowId === null || dataIndexOfRow(s, rowId) !== undefined);

/** Writes one waiting text as one change with the rows it needs, the cursor left where the user has it; answers why when it was refused. */
async function landWrite(kit: StoreKit, id: number): Promise<Refused | null> {
  const { get } = kit;
  const queued = () => get().blankWrites.find((write) => write.id === id);
  if (queued()?.columnId === null && !(await askForColumns(kit, id))) return { message: get().labels.columnActions.failed };
  let made: readonly unknown[] = [];
  for (;;) {
    const s = get();
    const write = queued();
    if (!write) return null;
    if (gestureRefusal(s) !== null) return { message: null };
    const missing = missingRows(s, write);
    // an open draft makes its row real when it commits, and this text can belong to that row
    if (missing > 0 && s.spareDraft !== null) {
      await when(kit, (now) => now.spareDraft === null);
      continue;
    }
    if (missing > made.length) {
      const rows = await makeRows(kit, s, missing);
      if (!rows || rows.some((row) => row == null)) return { message: null };
      made = rows;
      continue;
    }
    // the first ones drop out when the user made their places real meanwhile
    const appended = made.slice(made.length - missing);
    const accepted = await acceptText(s, write, appended);
    if (!("value" in accepted)) return accepted;
    const now = get();
    const latest = queued();
    // the row became real, its distance to the last row changed, a draft opened, or its row or column went away, while the schema answered
    if (!latest || latest.rowId !== write.rowId || missingRows(now, latest) !== missing || (missing > 0 && now.spareDraft !== null) || gestureRefusal(now) !== null || !targetExists(now, latest)) continue;
    applyText(kit, now, { write: latest, appended, ...accepted });
    return null;
  }
}

type AcceptedText = { write: BlankWrite; appended: readonly unknown[]; value: unknown; warnings: CellErrorEntry[] };

function applyText(kit: StoreKit, now: DataGridStoreState, accepted: AcceptedText): void {
  const { write, appended, value, warnings } = accepted;
  const viewRowIndex = write.rowId === null ? now.viewIndex.length + appended.length - 1 : viewRowOfId(now, write.rowId);
  const columnId = now.visibleColumns.find((column) => column.id === write.columnId)?.id;
  if (viewRowIndex === -1 || columnId === undefined) return writeHiddenCell(kit, now, accepted);
  getInternalActions(kit.api)._applyCellUpdates([{ viewRowIndex, columnId, value }], { source: "edit", rejected: [], warnings, appended: appended.length > 0 ? appended : undefined }, true);
}

/** Writes a cell that a filter, a page, or a hidden column keeps out of view. */
function writeHiddenCell({ api }: StoreKit, s: DataGridStoreState, { write: { rowId, columnId }, appended, value, warnings }: AcceptedText): void {
  const { _commitChange } = getInternalActions(api);
  const column = s.columns.find((candidate) => candidate.id === columnId);
  if (!column) return;
  const written = (row: unknown): unknown => setCellValue<unknown, typeof column>(row, column, value);
  if (rowId === null) {
    const rows = appended.map((row, i) => (i === appended.length - 1 ? written(row) : row));
    const first = s.data.length;
    _commitChange({ source: "edit", ops: rows.map((row, i) => ({ type: "insert", rowId: s.getRowId(row, first + i), row, index: first + i })) }, warnings, true);
    return;
  }
  const row = s.data[dataIndexOfRow(s, rowId) ?? -1];
  if (row === undefined) return;
  const prev = getCellValue<unknown, typeof column>(row, column);
  _commitChange({ source: "edit", ops: [{ type: "update", rowId, row: written(row), prev: row, cells: [{ columnId: column.id, value, prev }] }] }, warnings);
}

type BlankWriteActions = Pick<DataGridInternalActions, "_commitBlankEdit" | "_cancelBlankEdit" | "_landBlankWrites">;

/** The commit of the blank column editor: writes run one after the other, so a second one never asks twice for the same column or row. */
export function createBlankWrites(kit: StoreKit): BlankWriteActions {
  const { get, set, dataWrite } = kit;
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    // a grid that left the page asks its app for nothing; one that was only hidden goes on when it shows
    for (let write = get().blankWrites[0]; write && !dataWrite.disposed; write = get().blankWrites[0]) {
      const { id } = write;
      let refused: Refused | null;
      try {
        await when(kit, (s) => gestureRefusal(s) === null);
        refused = await landWrite(kit, id);
      } catch (error) {
        reportCallbackError("a write into a blank column failed:", error);
        refused = { message: null };
      }
      // a grid that turned read-only or left the page refuses nothing for good: the text waits
      if (refused && (dataWrite.disposed || gestureRefusal(get()) !== null)) continue;
      // the text comes back once the user has no other editor open
      // a start leaves its gate just before its editor opens, so look again
      while (refused && !noEditor(get())) await when(kit, noEditor);
      const latest = get().blankWrites.find((queued) => queued.id === id);
      set({ blankWrites: get().blankWrites.filter((queued) => queued.id !== id) });
      if (refused && latest) await reopen(kit, latest, refused);
    }
    running = false;
  };
  const land = (more: readonly Omit<BlankWrite, "id">[] = []): void => {
    if (more.length > 0) set({ blankWrites: [...get().blankWrites, ...more.map((write) => ({ ...write, id: ++writeIds }))] });
    void run();
  };
  return {
    _landBlankWrites: land,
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
      });
      if (stayed && movement) get().scrollToCellImpl?.(target);
      if (text !== "") land([{ coord: edit.coord, rowId: edit.rowId, columnId: edit.columnId, text }]);
    },
    _cancelBlankEdit() {
      if (get().blankEdit) set({ blankEdit: null });
    },
  };
}

/** Whether an edit start waits for `createRow` or `onBeforeEditStart`. */
const editStarts = (s: DataGridStoreState): boolean => s.editing === null && (s.gatesPending.has("createRow") || s.gatesPending.has("onBeforeEditStart"));

const noEditor = (s: DataGridStoreState): boolean => s.editing === null && s.blankEdit === null && !editStarts(s);

/** Gives a refused text back in an open editor: on the new column when it exists, else on the blank one. */
async function reopen(kit: StoreKit, { coord, text }: BlankWrite, { message }: Refused): Promise<void> {
  const { get, api } = kit;
  const s = get();
  const { failed } = s.labels.columnActions;
  if (coord.row === -1 || coord.col === -1) return emitGridError(api, { code: "column-action-failed", message: failed, error: new Error("the row or column of a typed text left the grid, so the text is not saved") });
  if (coord.col >= s.visibleColumns.length) return startBlankEdit(kit, coord, text, message);
  const columnId = s.visibleColumns[coord.col]?.id;
  s.actions.startEditingAt(coord, text);
  // the two gates run one after the other
  while (editStarts(get())) await when(kit, (now) => !editStarts(now));
  const { editing } = get();
  if (editing === null || editing.columnId !== columnId || editing.initialText !== text) {
    return emitGridError(api, { code: "column-action-failed", message: failed, error: new Error("the cell of a typed text opened no editor, so the text is not saved"), columnId });
  }
  if (message !== null) getInternalActions(api)._setEditingError(message);
}
