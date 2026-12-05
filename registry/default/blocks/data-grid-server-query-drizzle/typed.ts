/** The value at `key`, for reads whose key the caller proved present; a missing value throws. */
export function getOrThrow<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) throw new RangeError(`[data-grid-server-query-drizzle] no value for key ${String(key)}`);
  return value;
}
