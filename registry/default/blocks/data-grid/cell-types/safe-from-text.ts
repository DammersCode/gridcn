import { isThenable } from "../store/async-gate";
import { reportCallbackErrorOnce } from "../store/write-ack";
import type { CellValidate } from "../validation/validate-cell";
import type { AnyCellType } from "../store/types";

/** The message of a refusal without `rejectText(message)`; the grid reports `labels.grid.editorTextRejected` in its place. */
export const UNPARSEABLE_MESSAGE = "The text could not be parsed";

/** A parsed cell: the value, plus the validator that decides it (a rejecting one when `fromText` threw). */
export type ParsedCellText = { value: unknown; validate: CellValidate };

/** Thrown by a built-in `fromText` for text it deliberately rejects; the cell reports a rejection, and the error does not go to `reportError`. */
export class UnparseableTextError extends Error {
  /** Set by {@link rejectText}; a built-in type's message embeds the text, so it is never shown. */
  explicitMessage?: string | undefined;
}

/**
 * Refuses the text inside a cell type's `fromText`: the cell keeps its value, and the grid reports the
 * text to `onValidationError` with `message`, as the built-in types do. Typed `never`, so it fits any `fromText` return:
 * `fromText: (text) => parseRating(text) ?? rejectText("Enter 0 to 5")`.
 */
export function rejectText(message?: string): never {
  const error = new UnparseableTextError(message ?? UNPARSEABLE_MESSAGE);
  if (message !== undefined) error.explicitMessage = message;
  throw error;
}

// A rejecting validator throws, so `thrown: true` blocks the cell under validationMode "warn" too.
const rejectionValidators = new WeakSet<object>();
const deliberateRejections = new WeakSet<object>();

function rejecting(message: string, deliberate: boolean): CellValidate {
  const validate: CellValidate = () => {
    throw new Error(message);
  };
  rejectionValidators.add(validate);
  if (deliberate) deliberateRejections.add(validate);
  return validate;
}

const rejectUnparseable = rejecting(UNPARSEABLE_MESSAGE, true);
const rejectFaulty = rejecting(UNPARSEABLE_MESSAGE, false);

function rejectionOf(error: UnparseableTextError): CellValidate {
  return error.explicitMessage === undefined ? rejectUnparseable : rejecting(error.explicitMessage, true);
}

/**
 * Runs `cellType.fromText` so a throw becomes a rejected cell instead of an aborted write.
 * The first throw of each cell type goes to `reportError`; a {@link rejectText} refusal does not.
 */
export function safeFromText(
  cellType: AnyCellType,
  text: string,
  options: unknown,
  validate: CellValidate,
): ParsedCellText {
  try {
    return { value: cellType.fromText(text, options), validate };
  } catch (error) {
    if (!(error instanceof UnparseableTextError)) reportCallbackErrorOnce(cellType, "fromText", "a cell type's fromText threw, so the cell is rejected. Call rejectText() in fromText to refuse text without this report:", error);
    return { value: undefined, validate: error instanceof UnparseableTextError ? rejectionOf(error) : rejectFaulty };
  }
}

/** True when {@link safeFromText} caught a throw for this cell. */
export function isUnparseable(parsed: ParsedCellText): boolean {
  return rejectionValidators.has(parsed.validate as object); // a WeakSet holds objects; validate is a function
}

/** True when the cell type rejected the text on purpose with {@link UnparseableTextError}. */
export function isRejectedText(parsed: ParsedCellText): boolean {
  return deliberateRejections.has(parsed.validate as object); // same WeakSet key
}

const HOOK_FAILED = Symbol("hookFailed");

/**
 * Runs a consumer parse hook (`processCellFromClipboard`, `processCellFromText`) for one cell. A sync throw or a
 * rejected promise rejects that cell like unparseable text and the batch goes on; the first one per `options.scope` goes to `reportError`,
 * unless `options.aborted` says the run was cancelled before the promise settled. Settle async values with {@link settleHookFailure}.
 */
export function parseWithHook(hookName: string, run: () => unknown, validate: CellValidate, { scope, aborted }: { scope: object; aborted?: (() => boolean) | undefined }): ParsedCellText {
  const fail = (error: unknown) => reportCallbackErrorOnce(scope, hookName, `${hookName} threw for a cell, so that cell is rejected:`, error);
  try {
    const value = run();
    if (!isThenable(value)) return { value, validate };
    const settled = Promise.resolve(value).then(undefined, (error: unknown) => {
      if (!aborted?.()) fail(error);
      return HOOK_FAILED;
    });
    return { value: settled, validate };
  } catch (error) {
    if (error instanceof UnparseableTextError) return { value: undefined, validate: rejectionOf(error) };
    fail(error);
    return { value: undefined, validate: rejectFaulty };
  }
}

/** Turns the settled value of a failed async hook into a rejected cell. */
export function settleHookFailure<T extends { value: unknown; validate: unknown }>(item: T): T {
  return item.value === HOOK_FAILED ? { ...item, value: undefined, validate: rejectFaulty } : item;
}
