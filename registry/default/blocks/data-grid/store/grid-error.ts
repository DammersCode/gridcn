import { callIsolated } from "./write-ack";

/** The codes the grid and its add-ons send. A plugin may send a code of its own. */
export type GridErrorCode =
  | "load-failed"
  | "save-refused"
  | "save-timeout"
  | "save-conflict-limit"
  | "views-load-failed"
  | "views-save-failed"
  | "comments-load-failed"
  | "lookup-load-failed"
  | "import-failed"
  | "export-failed"
  | "print-failed"
  | "aggregate-failed"
  | "filter-values-load-failed"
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

/** A {@link GridErrorEvent} before delivery. `message` is the display text; take it from `labels` so a translated grid shows translated text. */
export type GridErrorInput = GridErrorEvent;

type ErrorSink = { getState(): object };

/**
 * Sends `input` to the grid's `onError` on a microtask, or runs `fallback` when the grid has none. Without a store
 * (before mount or after unmount) `fallback` runs too. A throw or a rejection of `onError` goes to `reportError`.
 */
export function emitGridError(store: ErrorSink | null | undefined, input: GridErrorInput, fallback?: () => void): void {
  const onError = (store?.getState() as { onError?: ((event: GridErrorEvent) => void) | undefined } | undefined)?.onError;
  if (!onError) {
    fallback?.();
    return;
  }
  queueMicrotask(() => callIsolated("onError threw:", () => onError(input)));
}
