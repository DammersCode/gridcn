import { createWarnOnce } from "../is-dev";
import type { AnyColumnDef } from "../store/types";
import { fieldOf } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const MEMBERS = { filterOperators: "operators", filterMatch: "match", filterCompare: "compare" } as const;
const migrated = new WeakMap<AnyColumnDef, AnyColumnDef>();
const REPLACEMENTS = { filterOperators: "filter.operators", filterMatch: "filter.match", filterCompare: "filter.compare" } as const;
const warnPageOnce = createWarnOnce();

/** Warns once per key and per `warnOnce` (one per grid) in development when a column still spells a filter member flat; the flat key still works when `filter` lacks that member. */
export function warnLegacyFilterKeys(column: AnyColumnDef, warnOnce: ReturnType<typeof createWarnOnce> = warnPageOnce): void {
  for (const [oldKey, replacement] of Object.entries(REPLACEMENTS)) {
    if (!(oldKey in column)) continue;
    if (process.env.NODE_ENV !== "production") warnOnce(oldKey, `column "${column.id}": \`${oldKey}\` moved to \`${replacement}\` (\`filter: { ${replacement.slice(7)} }\`); the flat key is still read, rename it`);
  }
}

/** Returns the column with flat `filterOperators`, `filterMatch`, and `filterCompare` moved into `filter` where that member is absent; other columns pass through by identity. */
export function withLogicalFilter(column: AnyColumnDef): AnyColumnDef {
  const legacyKeys = Object.keys(MEMBERS).filter((key) => fieldOf(column, key) !== undefined);
  if (legacyKeys.length === 0) return column;
  const cached = migrated.get(column);
  if (cached) return cached;
  const filter: Record<string, unknown> = { ...column.filter };
  for (const key of legacyKeys) {
    const member = MEMBERS[key as keyof typeof MEMBERS]; // key is a legacy member name here
    filter[member] ??= fieldOf(column, key);
  }
  const next = { ...column, filter } as AnyColumnDef; // the spread keeps every column field and replaces only filter
  migrated.set(column, next);
  return next;
}
