import type { DataChange, DataOp, ReadonlyRow } from "../types";
import type { DataGridActions } from "./types";
import { isThenable } from "./async-gate";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** One refusal in a {@link SaveAck}: the row the server refused, and optionally one of its columns. */
export type SaveRejection<TData = unknown> = {
  rowId: string;
  /** Limits the refusal to this column of an update; omitted, every entry of the row is refused. */
  columnId?: string | undefined;
  /** Display text for `onSaveRejected`; the grid does not render it. */
  message?: string | undefined;
  /** Keeps the refused value and marks its cells with `message` instead of reverting. Default `false`. */
  keep?: boolean | undefined;
  /** Set by the grid: `"timeout"` marks a refusal because `onSave` outlived `saveTimeoutMs`. */
  reason?: "timeout" | undefined;
  /**
   * The row as the server holds it now. The revert puts this row in place of the refused one, unless a newer
   * write to the row is pending. A refused delete restores it; a refused insert removes the row. The row's
   * id must equal `rowId`, otherwise the grid does a plain revert.
   */
  current?: TData | undefined;
};

/** The second argument of `onSave`. */
export type SaveContext = {
  /** The grid's actions, so a save can write the server's answer back without a grid ref. */
  actions: DataGridActions;
  /** Aborts when the grid unmounts or `saveTimeoutMs` runs out; pass it to `fetch`. */
  signal: AbortSignal;
};

/** Hands a throw of a consumer callback to the page (`reportError`), or to `console.error` where the platform has none. */
export function reportCallbackError(message: string, error: unknown, prefix = "[data-grid]"): void {
  if (typeof reportError === "function") reportError(error);
  else console.error(`${prefix} ${message}`, error);
}

const reportedKeys = new WeakMap<object, Set<string>>();

/**
 * {@link reportCallbackError} once per `scope` (a grid, a column, a hook) and `key`, for a callback that runs per row, cell, or render.
 * The report waits for a microtask, so a throw during a render never reaches `reportError` inside it; a server render prints a console error.
 */
export function reportCallbackErrorOnce(scope: object, key: string, message: string, error: unknown, prefix = "[data-grid]"): void {
  let keys = reportedKeys.get(scope);
  if (!keys) reportedKeys.set(scope, (keys = new Set()));
  if (keys.has(key)) return;
  keys.add(key);
  if (typeof window === "undefined") console.error(`${prefix} ${message}`, error);
  else queueMicrotask(() => reportCallbackError(message, error, prefix));
}

/** Reports the first throw of the per-row or per-cell function `key` per `scope` as "`key` threw:". */
export function reportOnce(scope: object, key: string, error: unknown): void {
  reportCallbackErrorOnce(scope, key, `${key} threw:`, error);
}

/** Reports the first throw of the column function `key` once per `grid` and column, so inline columns report once; without a grid, once per function `fn`. */
export function reportColumnOnce(grid: object | undefined, fn: object, columnId: string, key: string, error: unknown, message?: string): void {
  reportCallbackErrorOnce(grid ?? fn, grid ? `${key} ${columnId}` : key, message ?? `${key} threw:`, error);
}

/** Runs a per-row or per-cell consumer function; a throw goes to {@link reportOnce} and returns `fallback()`. On the server, the only catch of an `accessorFn` or class hook throw. Never wraps a render function: a catch would swallow the suspend signal of `use`. Without `scope` the throw leaves. */
export function callOnce<T>(scope: object | undefined, key: string, call: () => T, fallback: () => T): T {
  if (!scope) return call();
  try {
    return call();
  } catch (error) {
    reportOnce(scope, key, error);
    return fallback();
  }
}

/** What {@link callIsolated} returns for a callback that returns `T`. */
export type Isolated<T> = [T] extends [never] ? undefined : T extends PromiseLike<unknown> ? Promise<Awaited<T> | undefined> : T | undefined;

/**
 * Runs a consumer callback; a throw, or the rejection of a promise it returns, goes to {@link reportCallbackError}.
 * Returns the callback's value, or `undefined` after a throw. For a promise it returns a promise that never rejects: it resolves with the value, or `undefined` after a rejection.
 * An add-on passes its own `prefix` for the console fallback.
 */
export function callIsolated<T>(message: string, call: () => T, prefix = "[data-grid]"): Isolated<T> {
  try {
    const result = call();
    if (!isThenable(result)) return result as Isolated<T>; // a non-thenable result is already the Isolated value
    return Promise.resolve(result).then(undefined, (error: unknown) => { // the rejection handler returns the same Isolated type
      reportCallbackError(message, error, prefix);
      return undefined;
    }) as Isolated<T>;
  } catch (error) {
    reportCallbackError(message, error, prefix);
    return undefined as Isolated<T>; // undefined stands for the Isolated void case
  }
}

/** The error a save that outlived `saveTimeoutMs` settles with. */
export class SaveTimeoutError extends Error {
  constructor(ms: number) {
    super(`onSave did not settle within ${ms} ms`);
    this.name = "SaveTimeoutError";
  }
}

/** What a promise returned by `onSave` resolves with. `void` accepts the whole change. */
export type SaveAck<TData = unknown> = void | { rejected?: readonly SaveRejection<TData>[] | undefined };

/** Context of `onSaveRejected`. */
export type SaveRejectedContext<TData> = {
  /** The change `onSave` received. */
  change: DataChange<TData>;
  /** After an id swap (`replaceRowId`) the entries carry the new ids, while `change` keeps the ids it had. */
  rejected: readonly SaveRejection<TData>[];
  /** The rejection reason of the `onSave` promise; `null` when it resolved with `{ rejected }`. */
  error: unknown;
  /** `true` when the grid wrote a revert; `false` when every refused entry set `keep` or nothing was left to revert. */
  reverted: boolean;
  /** The rows whose merged row the server refused for round {@link MAX_CONFLICT_ROUNDS}, so the grid reverted them without asking `resolveSaveConflict` again. Absent when no row reached the cap. */
  conflictLimitRowIds?: readonly string[] | undefined;
};

/** What `resolveSaveConflict` receives for one refused row that has a usable `current`. */
export type SaveConflictContext<TData> = {
  rowId: string;
  /** The row in the grid now. */
  mine: ReadonlyRow<TData>;
  /** The server's row (`SaveRejection.current`). */
  theirs: TData;
  /** The refused change `onSave` received. */
  change: DataChange<TData>;
  /** `SaveRejection.message`. */
  message?: string | undefined;
  /** Aborts when a newer write to the row starts or the grid unmounts; an answer after that is ignored. */
  signal: AbortSignal;
  /**
   * The round of this conflict, from 1. A `"merge"` change that the server refuses again starts the next round. After
   * round 3 the grid stops asking, reverts the row as for a refusal without `current`, and sends `save-conflict-limit` to `onError` (with `onSaveRejected`, only that callback hears of the final refusal, through `conflictLimitRowIds`).
   */
  attempt: number;
};

/** The most rounds `resolveSaveConflict` answers for one row before the grid reverts it. */
export const MAX_CONFLICT_ROUNDS = 3;

/** The answer of `resolveSaveConflict`: take the server's row, keep the grid's row, or save a merged row. */
export type SaveResolution<TData> = "theirs" | "mine" | { row: TData } | void;

/** Status of a row with an acknowledged write: pending, or refused and reverted. */
export type RowSaveStatus = "saving" | "failed";

export const EMPTY_SAVE_STATUS: ReadonlyMap<string, RowSaveStatus> = new Map();

/** The grid reads at most this many rejections of one ack. */
export const MAX_WRITE_REJECTIONS = 10_000;

/** The rejections of a settled ack: a thrown error or more than {@link MAX_WRITE_REJECTIONS} rejections refuse every row of the change; a malformed ack keeps its valid entries. */
export function readRejections(change: DataChange<unknown>, ack: SaveAck, error: unknown, failed: boolean, warn?: (key: string, message: string) => void): SaveRejection[] {
  const rejected = ack?.rejected;
  if (!failed && Array.isArray(rejected) && rejected.length > MAX_WRITE_REJECTIONS) {
    if (process.env.NODE_ENV !== "production") warn?.("rejection bound", `an onSave answer listed more than ${MAX_WRITE_REJECTIONS} rejections, so the grid refuses every row of that change. Send at most ${MAX_WRITE_REJECTIONS} rejections, or reject with an error`);
    return readRejections(change, undefined, undefined, true);
  }
  if (failed) {
    const message = error instanceof Error ? error.message : undefined;
    const reason = error instanceof SaveTimeoutError ? ({ reason: "timeout" } as const) : {};
    return [...new Set(change.ops.map((op) => op.rowId))].map((rowId) => ({ rowId, ...(message === undefined ? {} : { message }), ...reason }));
  }
  if (!Array.isArray(rejected)) return [];
  const out: SaveRejection[] = [];
  for (const entry of rejected as readonly unknown[]) { // rejected entries are consumer-shaped; checked structurally below
    if (typeof entry !== "object" || entry === null || typeof (entry as SaveRejection).rowId !== "string") continue; // same consumer-shaped entry
    const { rowId, columnId, message, current, keep } = entry as SaveRejection; // the entry passed the structural check above
    out.push({
      rowId,
      ...(typeof columnId === "string" ? { columnId } : {}),
      ...(typeof message === "string" ? { message } : {}),
      ...(keep === true ? { keep } : {}),
      ...(current !== undefined && current !== null ? { current } : {}),
    });
  }
  return out;
}

/** The `change.ops` entries that `rejected` refuses; a cell-level update keeps only its refused cells. */
export function refusedOps(change: DataChange<unknown>, rejected: readonly SaveRejection[]): DataOp<unknown>[] {
  const wholeRows = new Set<string>();
  const cellsByRow = new Map<string, Set<string>>();
  for (const { rowId, columnId } of rejected) {
    if (columnId === undefined) wholeRows.add(rowId);
    else {
      let cells = cellsByRow.get(rowId);
      if (!cells) cellsByRow.set(rowId, (cells = new Set()));
      cells.add(columnId);
    }
  }
  const ops: DataOp<unknown>[] = [];
  for (const op of change.ops) {
    if (wholeRows.has(op.rowId)) {
      ops.push(op);
      continue;
    }
    const columns = cellsByRow.get(op.rowId);
    if (!columns) continue;
    if (op.type !== "update" || !op.cells) {
      ops.push(op);
      continue;
    }
    const cells = op.cells.filter((cell) => columns.has(cell.columnId));
    if (cells.length > 0) ops.push({ ...op, cells });
  }
  return ops;
}
