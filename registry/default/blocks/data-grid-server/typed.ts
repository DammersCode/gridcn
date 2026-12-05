/** The element at `index`, for reads whose bounds the caller proved; a missing element throws. */
export function at<T>(items: ArrayLike<T>, index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`[data-grid-server] no element at index ${index}`);
  return item;
}

/** Whether `value` is not `undefined`; as a `filter` callback it narrows the array type. */
export const isDefined = <T,>(value: T | undefined): value is T => value !== undefined;

/** Whether `value` is a non-null object, so its keys can be read as `unknown`. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Whether `value` has a callable `then`, as a promise or any other thenable has. */
export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (typeof value === "object" || typeof value === "function") && value !== null && "then" in value && typeof value.then === "function";
}
