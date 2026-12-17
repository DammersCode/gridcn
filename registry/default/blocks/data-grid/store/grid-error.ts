import { fieldOf } from "../lib/typed";
import { callIsolated } from "./write-ack";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The codes the grid and its add-ons send. A plugin can send a code of its own. */
export type GridErrorCode =
  | "load-failed"
  | "save-refused"
  | "save-timeout"
  | "save-conflict-limit"
  | "views-load-failed"
  | "views-save-failed"
  | "comments-load-failed"
  | "comments-save-failed"
  | "lookup-load-failed"
  | "import-failed"
  | "export-failed"
  | "print-failed"
  | "aggregate-failed"
  | "filter-values-load-failed"
  | "paste-resolve-failed"
  | "column-action-failed"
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
  /** The column the failure concerns, such as the column of a lookup or a column action. */
  columnId?: string | undefined;
  /** Runs the failed operation again. Absent when the operation has no retry. */
  retry?: (() => void) | undefined;
};

/** A {@link GridErrorEvent} before delivery. `message` is the display text; take it from `labels` so a translated grid shows translated text. */
export type GridErrorInput = GridErrorEvent;

/** What {@link emitGridError} reads: a grid store, or any object whose state holds an optional `onError` handler. */
export type ErrorSink = { getState(): object };

const isErrorHandler = (value: unknown): value is (event: GridErrorEvent) => void => typeof value === "function";

/**
 * Sends `input` to the grid's `onError` on a microtask, or runs `fallback` when the grid has none. Without a store
 * (before mount or after unmount) `fallback` runs too. The default `fallback` writes a development warning with the
 * code. A throw or a rejection of `onError` goes to `reportError`.
 */
export function emitGridError(store: ErrorSink | null | undefined, input: GridErrorInput, fallback?: () => void): void {
  deliver(store ? fieldOf(store.getState(), "onError") : undefined, input, fallback);
}

/**
 * Sends an add-on failure to the add-on's own `onError` when given, else to the grid's `onError` like {@link emitGridError}.
 * `retry` waits one microtask, so a retry that a handler runs at once finds the failed operation settled.
 */
export function emitAddonError<E extends GridErrorEvent>(onError: ((event: E) => void) | undefined, store: ErrorSink | null | undefined, event: E, fallback?: () => void): void {
  const { retry } = event;
  const input = retry ? { ...event, retry: () => queueMicrotask(retry) } : event;
  if (onError) deliver(onError, input, fallback);
  else emitGridError(store, input, fallback);
}

function deliver<E extends GridErrorEvent>(onError: unknown, input: E, fallback: (() => void) | undefined): void {
  if (!isErrorHandler(onError)) {
    if (fallback) fallback();
    else if (process.env.NODE_ENV !== "production") console.warn(`[data-grid] ${input.code}: ${input.message}`, input.error);
    return;
  }
  queueMicrotask(() => callIsolated("onError threw:", () => onError(input)));
}
