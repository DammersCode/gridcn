/** The element at `index`, for reads whose bounds the caller proved; a missing element throws. */
export function at<T>(items: ArrayLike<T>, index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`[data-grid-find-replace] no element at index ${index}`);
  return item;
}

/** Whether `value` is a non-null object, so its keys can be read as `unknown`. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
