import type { ViewCoord } from "../types";
import type { ValidateResult } from "../validation/validate-cell";
import { isThenable } from "./async-gate";
import { clampIndex, computeSearchMatches, lastPageOf, mergeCellErrors, selectCellOf } from "./compute";
import { blankCellAfter, blankColumnCount, noteOwnRows, type BlankCell } from "./blank-columns";
import { computeCommit, foldAppendedRows, startCreatedRows, withAppendedRows } from "./commit";
import { holdInSlot, supersede, type GateRun } from "./gate-signal";
import { isColumnSelectable } from "./group-positions";
import { editEndOf, editCellOf, emitAfterWrites, rebuildRowOpView, rowsToValidate, writeThenEmit, type WriteEnv } from "./data-write-core";
import { forgetDeferredRows } from "./deferred-rows";
import { getInternalActions } from "./internal-actions";
import { viewReordersRows } from "./follow-active-row";
import type { StoreKit } from "./store-kit";
import type { DataGridStoreState } from "./types";
import { reportCallbackError } from "./write-ack";
import { columnRefusal, gestureRefusal } from "./write-refusal";
import { draftRowOf, editsSpareDraft, hasBlankRows, isSpareRow, lastCursorRow, spareRowShown } from "./spare-row-view";

/** `s` with the draft and the empty rows above it as its last data and view rows, so the edit and the commit resolve the draft's view row to it. */
export function withSpareDraft(s: DataGridStoreState): DataGridStoreState {
  return s.spareDraft ? withAppendedRows(s, [...s.spareDraft.gap, s.spareDraft.row]) : s;
}

/** The rows a fill, paste, or click into the spare row adds: one `createRow` call each with `source`, results or promises of them; `null` when one threw. */
export function createSpareRows(s: DataGridStoreState, count: number, source: "fill" | "paste" | "spare", run: GateRun): unknown[] | null {
  const createRow = s.createRow;
  if (!createRow) return null;
  const last = s.data.length - 1;
  return startCreatedRows(createRow, s.data.length, count, { signal: run.signal, anchorRowId: last < 0 ? null : s.getRowId(s.data[last], last), position: "below", parentId: null, source }, run);
}

// The start an async `createRow` holds up, so the keys typed meanwhile join it.
const pendingStarts = new WeakMap<GateRun, { at: BlankCell; text: string | undefined }>();
/** Per gate tracker, the typed start that waits on an async `createRow`: a click must not drop its text. */
const waitingStartOf = new WeakMap<object, GateRun>();

/** Starts an edit on a spare row: `createRow` makes the draft and the empty rows above it, then the editor opens on it, or `activate` commits an `activate` cell type. */
export function startSpareEdit({ get, set, api, gates, edits }: StoreKit, coord: ViewCoord, initialText: string | undefined, activate?: (now: DataGridStoreState, at: ViewCoord) => void): void {
  const s = get();
  const column = s.visibleColumns[coord.col];
  const createRow = s.createRow;
  if (!column || !createRow || !isColumnSelectable(column) || !isSpareRow(s, coord.row)) return;
  if (Boolean(s.cellTypes[column.type ?? "text"]?.activate) !== (activate !== undefined)) return;
  const held = edits.slot.run;
  const waiting = held && !held.aborted ? pendingStarts.get(held) : undefined;
  if (waiting?.at.columnId === column.id && waiting.at.coord.row === coord.row) {
    if (initialText !== undefined) waiting.text = (waiting.text ?? "") + initialText;
    return;
  }
  supersede(gates, edits.slot);
  const last = s.data.length - 1;
  const lastRow = s.data[last];
  // the empty rows between the last row and this one
  const offset = coord.row - s.viewIndex.length;
  const start: { at: BlankCell; text: string | undefined } = { at: { coord, rowId: null, columnId: column.id }, text: initialText };
  const run = gates.begin("createRow", (now, prev) => {
    if (!spareRowShown(now)) return true;
    start.at = blankCellAfter(prev, now, start.at);
    const { at } = start;
    const here = now.activeCell === s.activeCell || (now.activeCell?.row === at.coord.row && now.activeCell.col === at.coord.col);
    if (here && at.rowId === null) return false;
    // the watch runs inside a store write
    queueMicrotask(here ? startOnRealRow : keepText);
    return true;
  });
  /** Another write made the row real while `createRow` answered: the edit starts there. */
  const startOnRealRow = (): void => {
    const { at, text } = start;
    // a filter, a page, or a hidden column keeps the cell out of view
    if (at.coord.row === -1 || at.coord.col === -1) return keepText();
    if (activate) getInternalActions(api)._activateCellAt(at.coord);
    else get().actions.startEditingAt(at.coord, text);
  };
  /** The user went on while the row is made: the cell takes the text all the same, unless the app decides on each edit. */
  const keepText = (): void => {
    const { at, text } = start;
    const now = get();
    if (text && hasBlankRows(now) && !now.onBeforeEditStart) getInternalActions(api)._landBlankWrites([{ ...at, text }]);
  };
  const open = (created: readonly unknown[]): void => {
    const now = get();
    const at = start.at.coord;
    // rows that became real above this one meanwhile drop out
    const rows = created.slice(-(at.row - now.viewIndex.length + 1));
    const row = rows.at(-1);
    if (rows.some((made) => made == null) || !isSpareRow(now, at.row) || at.col === -1 || columnRefusal(now, column, row, "edit")) return;
    const ref = { rowId: now.getRowId(row, now.data.length + rows.length - 1), columnId: column.id };
    const draft = { row, rowId: ref.rowId, gap: rows.slice(0, -1) };
    // an open edit on the old draft would stay behind without it
    if (now.editing && editsSpareDraft(now, now.editing)) getInternalActions(api)._cancelEditing("replaced");
    set({ spareDraft: draft });
    const dropped = (): void => {
      if (get().spareDraft === draft) set({ spareDraft: null });
    };
    edits.ask(get(), { coord: at, ref, activation: activate !== undefined, dropped }, activate ?? ((fresh, cell) => edits.openEditor(fresh, cell, ref, start.text)));
  };
  const created: unknown[] = [];
  try {
    const gate = { signal: run.signal, anchorRowId: lastRow === undefined ? null : s.getRowId(lastRow, last), position: "below", parentId: null, source: "spare" } as const;
    for (let i = 0; i <= offset; i++) created.push(createRow(s.data.length + i, gate));
  } catch (error) {
    run.cancel();
    // the edit is off, so a late rejection of a row before the throw has no reader
    for (const row of created) if (isThenable(row)) Promise.resolve(row).catch(() => {});
    reportCallbackError("createRow threw, so the edit does not start:", error);
    return;
  }
  if (!created.some(isThenable)) return open(created);
  pendingStarts.set(run, start);
  waitingStartOf.set(gates, run);
  const release = holdInSlot(gates, edits.slot, run);
  const finish = (): boolean => {
    if (waitingStartOf.get(gates) === run) waitingStartOf.delete(gates);
    return release();
  };
  Promise.all(created)
    .then((rows) => {
      if (finish()) open(rows);
    })
    .catch((error: unknown) => {
      if (finish()) reportCallbackError("createRow rejected, so the edit does not start:", error);
    });
}

/** The view after rows were added at the spare row: they stay last until the next sort or filter; with pages the view is rebuilt. */
export function viewWithNewLastRows(s: DataGridStoreState, nextData: readonly unknown[]): Partial<DataGridStoreState> & Pick<DataGridStoreState, "viewIndex"> {
  if (s.pageSize !== null) return rebuildRowOpView(s, nextData);
  const viewIndex = s.viewIndex.concat(Array.from({ length: nextData.length - s.data.length }, (_, i) => s.data.length + i));
  return {
    viewIndex,
    ...(viewReordersRows(s) && !s.viewStale ? { viewStale: true } : {}),
    ...(s.searchText.trim() === "" ? {} : computeSearchMatches(s, { data: nextData, viewIndex })),
  };
}

/** The page to turn to when rows are added after a full last page and the cursor goes on them; `null` when the page stays. */
export function turnedPage(s: DataGridStoreState, cursorRow: number): number | null {
  if (s.pageSize === null || s.viewIndex.length !== s.pageSize || cursorRow < s.viewIndex.length || viewReordersRows({ ...s, pageSize: null })) return null;
  return lastPageOf(s.data.length + 1, s.pageSize);
}

type CommitOptions = { verdict?: ValidateResult | undefined; untouched?: boolean | undefined };
/** `validate: false` skips `validateRow`, as `insertRowsAt` does for its empty rows. */
type CommitWrite = Pick<Extract<ReturnType<typeof computeCommit>, { change: unknown }>, "data" | "change" | "warnings"> & { validate?: false | undefined };

/** Writes the rows `grown` appends to `s` as one change whose inserts carry their final values, then `land`s the patch with the cursor at `cursor`. */
function insertSpareRow(env: WriteEnv, s: DataGridStoreState, grown: DataGridStoreState, result: CommitWrite, cursor: ViewCoord, land: (patch: Partial<DataGridStoreState>) => void): void {
  const { ctx } = env;
  const { nextData, ops } = foldAppendedRows(grown, grown.data.length - s.data.length, { nextData: result.data, ops: result.change.ops });
  const change = { ...result.change, ops };
  ctx.rowIndexCache.invalidate();
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = nextData;
  noteOwnRows(nextData);
  const turned = turnedPage(s, cursor.row);
  const page = turned !== null && !s.pageControlled ? { page: turned } : {};
  const view = { ...viewWithNewLastRows({ ...s, ...page }, nextData), ...page };
  const cursorRow = "page" in page ? cursor.row - s.viewIndex.length : cursor.row;
  const cellErrors = result.validate === false ? s.cellErrors : env.applyRowValidation(s, s.cellErrors, nextData, rowsToValidate(result.change.ops));
  const lastRow = Math.max(view.viewIndex.length, lastCursorRow({ ...s, ...view, data: nextData }));
  const activeCell = { row: clampIndex(cursorRow, lastRow), col: clampIndex(cursor.col, Math.max(0, s.visibleColumns.length + blankColumnCount(s) - 1)) };
  writeThenEmit(ctx, s, { next: nextData, change }, () =>
    land({
      data: nextData,
      rowIdentityVersion: s.rowIdentityVersion + 1,
      spareDraft: null,
      cellErrors: result.warnings ? mergeCellErrors(cellErrors, result.warnings) : cellErrors,
      ...view,
      activeCell,
      selection: selectCellOf({ ...s, ...view }, activeCell),
    }),
  );
  if (turned !== null) emitAfterWrites(ctx, ["onPageChange", () => s.onPageChange?.(turned)]);
}

/** Commits an `activate` result on the spare row as one `insert`: `true` wrote, `false` refused, `null` did nothing; a promise of it while an async schema answers. */
export function commitSpareActivation(env: WriteEnv, coord: ViewCoord, value: unknown, verdict?: ValidateResult): boolean | null | Promise<boolean | null> {
  const { get, set } = env;
  const s = get();
  const draft = s.spareDraft;
  const column = s.visibleColumns[coord.col];
  if (!draft || !column || gestureRefusal(s)) return null;
  const result = computeCommit(withSpareDraft(s), coord, value, verdict);
  const ref = { rowId: draft.rowId, columnId: column.id };
  if ("pending" in result) {
    const held = env.verdicts.holdCell(ref, result.pending, (settled) => {
      const now = get();
      // rows and columns can move while the schema answers
      const at = { row: draftRowOf(now), col: now.visibleColumns.findIndex((shown) => shown.id === column.id) };
      return now.spareDraft === draft ? commitSpareActivation(env, at, value, settled) : null;
    });
    // no answer, no write: the draft has no editor that would drop it
    return held.finally(() => get().spareDraft === draft && set({ spareDraft: null }));
  }
  if ("error" in result) {
    set({ spareDraft: null });
    env.emitBulkRejections("edit", [{ ...ref, viewRowIndex: coord.row, value, message: result.error }]);
    return false;
  }
  if ("noop" in result) {
    set({ spareDraft: null });
    return null;
  }
  // the cursor stays on the cell it toggled, now the new last row
  insertSpareRow(env, s, withSpareDraft(s), result, coord, set);
  return true;
}

/** Commits the edit of the spare row: one change whose one `insert` in `ops` carries the typed value. An empty or unchanged value drops the draft. */
export function commitSpareEdit(env: WriteEnv, value: unknown, movement: { dx: number; dy: number } | undefined, { verdict, untouched = false }: CommitOptions = {}): void {
  const { get, set, ctx, endEditSession } = env;
  const s = get();
  const editing = s.editing;
  if (!editing || !s.spareDraft || gestureRefusal(s)) return;
  const cellType = s.cellTypes[s.visibleColumns[editing.coord.col]?.type ?? "text"];
  const result: ReturnType<typeof computeCommit> = untouched || cellType?.isEmpty(value) ? { noop: true } : computeCommit(withSpareDraft(s), editing.coord, value, verdict);
  if ("pending" in result) {
    void env.verdicts.holdCell(editing, result.pending, (settled) => get().editing?.session === editing.session && commitSpareEdit(env, value, movement, { verdict: settled }));
    return;
  }
  if ("error" in result) {
    set({ editingError: result.error, editingRejectionCount: s.editingRejectionCount + 1 });
    emitAfterWrites(ctx, ["onEditRejected", () => s.onEditRejected?.(editCellOf(editing))]);
    return;
  }
  if ("noop" in result) {
    endEditSession(editing, () => set({ editing: null, editingError: null, spareDraft: null }));
    emitAfterWrites(ctx, ["onEditEnd", () => s.onEditEnd?.(editEndOf(editing, { result: "cancel", reason: "empty" }))]);
    return;
  }
  const clicked = s.activeCell !== null && (s.activeCell.row !== editing.coord.row || s.activeCell.col !== editing.coord.col) ? s.activeCell : null;
  // the new spare row sits one row further down
  const cursor = clicked ?? { row: editing.coord.row + (movement?.dy ?? 0), col: editing.coord.col + (movement?.dx ?? 0) };
  insertSpareRow(env, s, withSpareDraft(s), result, cursor, (patch) => {
    endEditSession(editing, () => set({ ...patch, editing: null, editingError: null }));
    emitAfterWrites(ctx, ["onEditEnd", () => s.onEditEnd?.(editEndOf(editing, { result: "commit" }))]);
  });
}

// an open edit holds a view row and a draft its own commit writes, so the add waits for both to end
const addsSpareRow = (s: DataGridStoreState): boolean => s.editing === null && s.spareDraft === null && spareRowShown(s);

/** Appends `row` at the spare row as one `insert`, the cursor on its first editable, selectable cell. */
function appendSpareRow(env: WriteEnv, s: DataGridStoreState, row: unknown): void {
  if (row == null || !addsSpareRow(s)) return;
  const grown = withAppendedRows(s, [row]);
  const col = s.visibleColumns.findIndex((column) => isColumnSelectable(column) && columnRefusal(s, column, row, "edit") === null);
  insertSpareRow(env, s, grown, { data: grown.data, change: { source: "row-operation", ops: [] }, validate: false }, { row: s.viewIndex.length, col: col === -1 ? Math.max(0, s.visibleColumns.findIndex(isColumnSelectable)) : col }, env.set);
  const now = env.get();
  if (now.activeCell) now.scrollToCellImpl?.(now.activeCell);
}

/** Adds one row after the last row through `createRow` with source `"spare"`; each call runs its own gate, so fast clicks each add a row. */
export function addSpareRow(env: WriteEnv): void {
  const s = env.get();
  const waiting = waitingStartOf.get(env.ctx.gates);
  if (hasBlankRows(s) || !addsSpareRow(s) || (waiting !== undefined && !waiting.aborted)) return;
  const run = env.ctx.gates.begin("createRow");
  const created = createSpareRows(s, 1, "spare", run)?.[0];
  if (run.aborted) return;
  if (!isThenable(created)) return appendSpareRow(env, s, created);
  const finish = holdInSlot(env.ctx.gates, { run: null }, run, (now) => !spareRowShown(now));
  Promise.resolve(created).then(
    (row) => {
      if (finish()) appendSpareRow(env, env.get(), row);
    },
    (error: unknown) => {
      if (finish()) reportCallbackError("createRow rejected, so the row is not added:", error);
    },
  );
}
