const merged = new WeakMap<readonly object[], { defaults: object; columns: readonly object[] }>();

function sameFields(a: object, b: object): boolean {
  const keysA = Object.keys(a);
  return keysA.length === Object.keys(b).length && keysA.every((key) => Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** `columns` with `defaults` under each column field by field; the result keeps its identity while the columns and the default fields stay the same. */
export function withDefaultColumn<T extends object>(columns: readonly T[], defaults: object | undefined): readonly T[] {
  if (!defaults || !Array.isArray(columns as unknown)) return columns;
  const cached = merged.get(columns);
  if (cached && sameFields(cached.defaults, defaults)) return cached.columns as readonly T[];
  const next = columns.map((column) => {
    const out: Record<string, unknown> = { ...defaults };
    for (const [key, value] of Object.entries(column)) if (value !== undefined) out[key] = value;
    return out as T;
  });
  merged.set(columns, { defaults, columns: next });
  return next;
}
