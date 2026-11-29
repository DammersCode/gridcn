import type { DataGridLabels } from "../labels";
import { callIsolated } from "./write-ack";

/** The codes the grid and its add-ons send. A plugin may send a code of its own. */
export type GridErrorCode =
  | "load-failed"
  | "save-refused"
  | "save-timeout"
  | "save-conflict-limit"
  | "views-load-failed"
  | "views-save-failed"
  | "comments-fetch-failed"
  | "lookup-load-failed"
  | "import-failed"
  | "export-failed"
  | "print-failed"
  | "aggregate-failed"
  | "filter-values-failed"
  | "paste-resolve-failed"
  | (string & {});

/** What the grid's `onError` receives for one failed operation: a load, a save, or an add-on request. */
export type GridErrorEvent = {
  code: GridErrorCode;
  /** Display text from `labels`, ready for a toast. */
  message: string;
  /** The rejection or the thrown value; `null` when the server answered with a refusal. */
  error: unknown;
  /** The rows the failure concerns, such as the refused rows of a save. */
  rowIds?: readonly string[] | undefined;
  /** The column the failure concerns, such as the lookup column. */
  columnId?: string | undefined;
  /** Runs the failed operation again. Absent when the operation has no retry. */
  retry?: (() => void) | undefined;
};

/** A {@link GridErrorEvent} before delivery. Without `message`, the grid takes it from `labels` for the load and save codes, and uses `code` otherwise. */
export type GridErrorInput = Omit<GridErrorEvent, "message"> & { message?: string | undefined };

type ErrorSink = { getState(): object };

const SAVE_CODES: ReadonlySet<string> = new Set(["save-refused", "save-timeout", "save-conflict-limit"]);

const messageOf = (input: GridErrorInput, labels: DataGridLabels): string => {
  if (input.message !== undefined) return input.message;
  if (input.code === "load-failed") return labels.grid.errorState;
  if (SAVE_CODES.has(input.code)) return labels.grid.saveRejected(input.rowIds?.length ?? 1);
  return input.code;
};

/**
 * Sends `input` to the grid's `onError` on a microtask, or runs `fallback` when the grid has none. Without a store
 * (before mount or after unmount) `fallback` runs too. A throw or a rejection of `onError` goes to `reportError`.
 */
export function emitGridError(store: ErrorSink | null | undefined, input: GridErrorInput, fallback?: () => void): void {
  const state = store?.getState() as { onError?: ((event: GridErrorEvent) => void) | undefined; labels: DataGridLabels } | undefined;
  const onError = state?.onError;
  if (!state || !onError) {
    fallback?.();
    return;
  }
  const event: GridErrorEvent = { ...input, message: messageOf(input, state.labels) };
  queueMicrotask(() => callIsolated("onError threw:", () => onError(event)));
}
