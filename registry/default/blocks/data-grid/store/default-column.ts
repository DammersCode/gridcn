import { fieldOf } from "../lib/typed";
const merged = new WeakMap<readonly object[], { defaults: object; columns: readonly object[] }>();

function sameFields(a: object, b: object): boolean {
  const keysA = Object.keys(a);
  return keysA.length === Object.keys(b).length && keysA.every((key) => Object.is(fieldOf(a, key), fieldOf(b, key)));
}

/** `columns` with `defaults` under each column field by field; the result keeps its identity while the columns and the default fields stay the same. */
export function withDefaultColumn<T extends object>(columns: readonly T[], defaults: object | undefined): readonly T[] {
  // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- the cast keeps the runtime check from narrowing
  if (!defaults || !Array.isArray(columns as unknown)) return columns; // the widening keeps the runtime isArray check from narrowing the consumer value away
  const cached = merged.get(columns);
  if (cached && sameFields(cached.defaults, defaults)) return cached.columns as readonly T[]; // the cache holds columns of any T, keyed by the same array
  const next = columns.map((column) => {
    const out: Record<string, unknown> = { ...defaults };
    for (const [key, value] of Object.entries(column)) if (value !== undefined) out[key] = value;
    return out as T; // the merged object is the column with the default fields filled in
  });
  merged.set(columns, { defaults, columns: next });
  return next;
}
