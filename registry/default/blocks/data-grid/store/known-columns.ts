import type { AnyColumnDef } from "./types";
import type { FilterNode, SortSpec } from "../types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const UNKNOWN_COLUMN_MESSAGE = "a sort or filter names an unknown column (its id is not in `columns`), so the grid ignores it";

/** The sort and filter cleaners of one store: each drops the specs of unknown columns and warns once. */
export function createUnknownColumnDrops(warnOnce: (key: string, message: string) => void) {
  return {
    dropUnknownSorts(sorts: SortSpec[], columns: readonly AnyColumnDef[]): SortSpec[] {
      const kept = keepKnownSorts(sorts, columns);
      if (process.env.NODE_ENV !== "production" && kept !== sorts) warnOnce("unknown column", UNKNOWN_COLUMN_MESSAGE);
      return firstSortPerColumn(kept);
    },
    dropUnknownFilters(nodes: FilterNode[], columns: readonly AnyColumnDef[]): FilterNode[] {
      const kept = keepKnownFilters(nodes, columns);
      if (process.env.NODE_ENV !== "production" && kept !== nodes) warnOnce("unknown column", UNKNOWN_COLUMN_MESSAGE);
      return kept;
    },
  };
}

export type UnknownColumnDrops = ReturnType<typeof createUnknownColumnDrops>;

/** `sorts` with the first sort of each column only, as the URL parser keeps; the array itself when no column repeats. */
export function firstSortPerColumn(sorts: SortSpec[]): SortSpec[] {
  const seen = new Set<string>();
  const kept = sorts.filter((spec) => !seen.has(spec.columnId) && seen.add(spec.columnId));
  return kept.length === sorts.length ? sorts : kept;
}

/** `sorts` without the specs of unknown columns; the array itself when none drops. */
export function keepKnownSorts(sorts: SortSpec[], columns: readonly AnyColumnDef[]): SortSpec[] {
  const known = new Set(columns.map((c) => c.id));
  const kept = sorts.filter((spec) => known.has(spec.columnId));
  return kept.length === sorts.length ? sorts : kept;
}

/** `nodes` without the filter rows of unknown columns, groups included; the array itself when none drops. */
export function keepKnownFilters(nodes: FilterNode[], columns: readonly AnyColumnDef[]): FilterNode[] {
  const known = new Set(columns.map((c) => c.id));
  return keepFilters(nodes, (id) => known.has(id));
}

/** `sorts` and `filters` without the specs of `removed` columns; the same arrays when none drops. */
export function dropRemovedColumnSpecs(sorts: SortSpec[], filters: FilterNode[], removed: ReadonlySet<string>): { sorts: SortSpec[]; filters: FilterNode[] } {
  if (removed.size === 0) return { sorts, filters };
  const kept = sorts.filter((spec) => !removed.has(spec.columnId));
  return { sorts: kept.length === sorts.length ? sorts : kept, filters: keepFilters(filters, (id) => !removed.has(id)) };
}

function keepFilters(nodes: FilterNode[], keep: (columnId: string) => boolean): FilterNode[] {
  let changed = false;
  const kept: FilterNode[] = [];
  for (const node of nodes) {
    if (!("filters" in node)) {
      if (keep(node.columnId)) kept.push(node);
      else changed = true;
      continue;
    }
    const children = keepFilters(node.filters, keep);
    if (children === node.filters) kept.push(node);
    else {
      changed = true;
      kept.push({ ...node, filters: children });
    }
  }
  return changed ? kept : nodes;
}
