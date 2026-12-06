import type { BenchmarkRow } from "../_lib/dataset";
import type { BenchCell } from "../_lib/driver";

/** The rows with the cells written, for grids that keep their rows in app state. */
export function applyCells(rows: readonly BenchmarkRow[], cells: readonly BenchCell[]): BenchmarkRow[] {
  const byRow = new Map<string, BenchCell[]>();
  for (const cell of cells) byRow.set(cell.rowId, [...(byRow.get(cell.rowId) ?? []), cell]);
  return rows.map((row) => {
    const changes = byRow.get(row.id);
    if (!changes) return row;
    const next = { ...row };
    for (const cell of changes) {
      if (cell.columnId === "age" || cell.columnId === "score") next[cell.columnId] = Number(cell.value);
      else next[cell.columnId] = String(cell.value);
    }
    return next;
  });
}
