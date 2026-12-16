/** A non-null object that is not an array; the same rule as the grid SDK `isRecord`. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `map.get(key)` for a key the caller knows is present; throws instead of returning `undefined`. */
export function getOrThrow<K, V>(map: { get(key: K): V | undefined; has(key: K): boolean }, key: K): V {
  const value = map.get(key);
  if (value === undefined && !map.has(key)) throw new RangeError("Missing map key");
  // present, so `undefined` here is a stored value of V, not a miss
  return value as V;
}
