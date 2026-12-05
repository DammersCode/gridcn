import type { InternalSyncProps } from "./types";

/** Whether an event-time gate answered with a promise instead of a plain value. */
export function isThenable<T = unknown>(value: unknown): value is PromiseLike<T> {
  return typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
}

/** Whether `value` is a native promise, also one from another realm; a foreign thenable, such as a query builder, is a plain value. */
export const isPromise = (value: unknown): value is Promise<unknown> => Object.prototype.toString.call(value) === "[object Promise]";

/** Runs `onRejected` on a native promise without calling a `then` that the app overrode. */
export const onPromiseRejection = (value: Promise<unknown>, onRejected: (error: unknown) => void): void => void Promise.prototype.then.call(value, undefined, onRejected);

/** Throws in every build where the grid needs a plain value and got a native promise; the promise's own rejection is dropped, so the throw is the one report. */
export function refusePromise(value: Promise<unknown>, message: string): never {
  onPromiseRejection(value, () => {});
  throw new TypeError(`[data-grid] ${message}`);
}

/** Whether `value` is an `async` function; a plain function that returns a promise is not one. */
export const isAsyncFunction = (value: unknown): boolean => typeof value === "function" && Object.prototype.toString.call(value) === "[object AsyncFunction]";

const RETURN_IT = "Return the result directly.";
const SCHEMA = "For an async check, pass a Standard Schema whose validate returns a promise.";
const COLUMN_SLOTS: Record<string, string> = {
  validate: SCHEMA,
  readOnly: "Return a boolean from what the row already holds.",
  accessorFn: "Load the value into the row before you pass data.",
  sortCompare: "Compare what the rows already hold.",
  aggregate: "Reduce the values that the rows already hold.",
  renderCell: "Render from what the row already holds, and load remote values into the rows.",
};
const CELL_TYPE_SLOTS: Record<string, string> = { validate: SCHEMA, isEmpty: RETURN_IT, compare: RETURN_IT, isEqual: RETURN_IT, toText: RETURN_IT, toSearchText: RETURN_IT };

/** Development only: one warning per `async` function in a slot that the grid calls synchronously and that gives a wrong result with a promise. */
export function warnAsyncSlots(props: Pick<InternalSyncProps, "columns" | "cellTypes" | "getRowId" | "commands" | "processCellForClipboard">, warnOnce: (key: string, message: string) => void): void {
  const check = (subject: string, fn: unknown, hint: string) => {
    if (isAsyncFunction(fn)) warnOnce(`async ${subject}`, `${subject} is an async function, but the grid calls it synchronously and takes its promise as the result. ${hint}`);
  };
  check("getRowId", props.getRowId, "Return an id that the row already holds.");
  check("processCellForClipboard", props.processCellForClipboard, "Return the text of the cell directly.");
  for (const column of props.columns) {
    for (const [slot, hint] of Object.entries(COLUMN_SLOTS)) check(`the ${slot} of column "${column.id}"`, (column as Record<string, unknown>)[slot], hint); // the column is read by slot name, which are keyed fields
    check(`the filter.match of column "${column.id}"`, column.filter?.match, RETURN_IT);
  }
  for (const [key, type] of Object.entries(props.cellTypes ?? {})) {
    if (!type) continue;
    for (const [slot, hint] of Object.entries(CELL_TYPE_SLOTS)) check(`the ${slot} of cell type "${key}"`, (type as Record<string, unknown>)[slot], hint); // same slot-name read on the cell type
    check(`the filter.match of cell type "${key}"`, type.filter?.match, RETURN_IT);
  }
  for (const [name, command] of Object.entries(props.commands ?? {})) check(`the when of command "${name}"`, command?.when, "Return a boolean, and wait inside run.");
}
