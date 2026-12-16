import { isThenable } from "../store/async-gate";

/** Throws when `condition` is falsy; narrows it to truthy after the call. */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** `items.at(index)` for an index the caller knows is in range (a negative index counts from the end); throws instead of returning `undefined`. */
export function at<T>(items: ArrayLike<T>, index: number): T {
  const position = index < 0 ? items.length + index : index;
  // range check, not `=== undefined`: an element type can include `undefined`
  if (!(position >= 0 && position < items.length)) throw new RangeError(`Index ${index} out of range`);
  // in range, so the read is a T; noUncheckedIndexedAccess cannot see the check above
  return items[position] as T;
}

/** `map.get(key)` for a key the caller knows is present; throws instead of returning `undefined`. */
export function getOrThrow<K, V>(map: { get(key: K): V | undefined; has(key: K): boolean }, key: K): V {
  const value = map.get(key);
  if (value === undefined && !map.has(key)) throw new RangeError("Missing map key");
  // present, so `undefined` here is a stored value of V, not a miss
  return value as V;
}

/** `value[key]` read as a plain property access, for an object whose type declares no such key. */
export function fieldOf(value: object, key: PropertyKey): unknown {
  return Reflect.get(value, key);
}

/** `items.findLastIndex(predicate)` without the ES2023 lib, which the create-vite tsconfig lacks. */
export function findLastIndex<T>(items: readonly T[], predicate: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) if (predicate(at(items, i))) return i;
  return -1;
}

/** A non-null object that is not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isDefined<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

/** True when no item is a thenable, so the list needs no `await`. */
// not a type guard: for `unknown[]` its false branch would narrow to `never`
export function allSync(items: readonly unknown[]): boolean {
  return items.every((item) => !isThenable(item));
}
