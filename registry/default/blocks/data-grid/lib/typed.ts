/** Throws when `condition` is falsy; narrows it to truthy after the call. */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** `items[index]` for an index the caller knows is in range; throws instead of returning `undefined`. */
export function at<T>(items: ArrayLike<T>, index: number): T {
  // range check, not `=== undefined`: an element type may include `undefined`
  if (!(index >= 0 && index < items.length)) throw new RangeError(`Index ${index} out of range`);
  return items[index] as T;
}

/** `map.get(key)` for a key the caller knows is present; throws instead of returning `undefined`. */
export function getOrThrow<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined && !map.has(key)) throw new RangeError("Missing map key");
  return value as V;
}

/** A non-null object that is not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isDefined<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

/** True when no item is a thenable, so the list needs no `await`. */
export function allSync<T>(items: readonly (T | PromiseLike<T>)[]): items is readonly T[] {
  return items.every((item) => !isThenable(item));
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (typeof value === "object" || typeof value === "function") && value !== null && "then" in value && typeof value.then === "function";
}
