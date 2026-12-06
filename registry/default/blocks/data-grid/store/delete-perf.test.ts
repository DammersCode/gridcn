import { describe, expect, it, vi } from "vitest";
import type { ColumnDef, DataChange } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

const ROW_COUNT = 50_000;
const COLUMN_COUNT = 20;

type WideRow = { [key: string]: string | number } & { id: string };

function makeColumns(): readonly ColumnDef<WideRow, unknown>[] {
  return Array.from({ length: COLUMN_COUNT }, (_, column) => ({
    id: `c${column}`,
    header: `C${column}`,
    accessorKey: `c${column}`,
  }));
}

function makeRows(): WideRow[] {
  return Array.from({ length: ROW_COUNT }, (_, row) => {
    const entry: WideRow = { id: `row-${row}` };
    for (let column = 0; column < COLUMN_COUNT; column++) {
      entry[`c${column}`] = `row-${row}-c${column}`;
    }
    return entry;
  });
}

/** The floor of a whole-grid clear: per row a new row object and one change entry per cell. */
function clearEveryCell(rows: readonly WideRow[]) {
  return rows.map((row) => {
    const next: WideRow = { ...row };
    const cells = [];
    for (let column = 0; column < COLUMN_COUNT; column++) {
      cells.push({ columnId: `c${column}`, value: "", prev: row[`c${column}`] });
      next[`c${column}`] = "";
    }
    return { type: "update", rowId: row.id, row: next, prev: row, cells };
  });
}

describe("deleteSelection perf (50k rows × 20 columns)", () => {
  it("clears a whole-grid selection in one batch within a few same-run row copies", () => {
    const rows = makeRows();
    const columns = makeColumns();
    const ratios: number[] = [];
    let change: DataChange<WideRow> | undefined;
    for (let round = 0; round < 3; round++) {
      const onDataChange = vi.fn();
      const store = createDataGridStore({ data: rows, columns, getRowId: (row: WideRow) => row.id, onDataChange, maxWriteCells: Infinity } as InternalSyncProps);
      const actions = store.getState().actions;
      actions.selectCellAt({ col: 0, row: 0 });
      actions.extendToAt({ col: COLUMN_COUNT - 1, row: ROW_COUNT - 1 });
      let start = performance.now();
      clearEveryCell(rows);
      const copyMs = performance.now() - start;
      start = performance.now();
      actions.deleteSelection();
      ratios.push((performance.now() - start) / copyMs);
      expect(onDataChange).toHaveBeenCalledTimes(1);
      change = (onDataChange.mock.calls[0] as [readonly WideRow[], DataChange<WideRow>])[1];
    }
    expect(change?.source).toBe("delete");
    expect(change?.ops).toHaveLength(ROW_COUNT);
    // Idle runs measured 4.5, 6.5 under coverage; a copy of the row per cleared cell measured 18.
    expect(Math.min(...ratios), "deleteSelection / row copies").toBeLessThan(11);
  }, 60_000);
});
