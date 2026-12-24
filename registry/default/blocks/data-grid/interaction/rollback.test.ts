import { describe, expect, it, vi } from "vitest";
import type { ColumnDef, DataChange } from "../types";
import { buildRollback, rebaseOntoCurrent, type OrphanReverts } from "./rollback";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const getRowId = (row: Row) => row.id;
const data: (Row | undefined)[] = [{ id: "a", name: "new" }, undefined, { id: "c", name: "c" }];
const source = { data, getRowId, columns };

const change: DataChange<Row> = {
  source: "edit",
  ops: [{ type: "update", rowId: "a", row: { id: "a", name: "new" }, prev: { id: "a", name: "old" }, cells: [{ columnId: "name", value: "new", prev: "old" }] }],
};

describe("lazy holes in the rows the history reads", () => {
  it("buildRollback skips an unloaded slot and reverts the loaded row", () => {
    const rollback = buildRollback(change, source);
    expect(rollback.ops).toMatchObject([{ type: "update", rowId: "a", row: { name: "old" } }]);
  });

  it("rebaseOntoCurrent skips an unloaded slot", () => {
    expect(rebaseOntoCurrent(change, source).ops).toMatchObject([{ type: "update", rowId: "a" }]);
  });
});

describe("kept reverts of rows that a later write deleted", () => {
  it("keeps 1,000 rows, drops the oldest past that, and warns in development", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const orphans: OrphanReverts = new Map();
    const editOf = (id: string): DataChange<Row> => ({ source: "edit", ops: [{ type: "update", rowId: id, row: { id, name: "new" }, prev: { id, name: "old" }, cells: [{ columnId: "name", value: "new", prev: "old" }] }] });
    for (let i = 0; i < 1000; i++) buildRollback(editOf(`gone${i}`), { data: [], getRowId, columns }, orphans);
    expect(warn).not.toHaveBeenCalled();
    buildRollback(editOf("gone1000"), { data: [], getRowId, columns }, orphans);
    expect({ size: orphans.size, oldest: orphans.has("gone0"), newest: orphans.has("gone1000") }).toEqual({ size: 1000, oldest: false, newest: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("more than 1000 rows wait for a revert"));
    warn.mockRestore();
  });
});

describe("one copy of a row for several cells", () => {
  type Item = { id: string; price: number; count: number };
  const item = (price: number, count: number): Item => Object.freeze({ id: "a", price, count });

  it("reads the final values through an accessorFn that caches by row, and leaves the source row as it was", () => {
    const totals = new WeakMap<Item, number>();
    const total = (row: Item): number => {
      if (!totals.has(row)) totals.set(row, row.price * row.count);
      return totals.get(row) ?? 0;
    };
    const itemColumns: readonly ColumnDef<Item, unknown>[] = [
      { id: "price", header: "Price", accessorKey: "price" },
      { id: "total", header: "Total", accessorFn: total, setValue: (row) => row },
      { id: "count", header: "Count", accessorKey: "count" },
    ];
    const [before, after] = [item(2, 3), item(5, 7)];
    const cells = [{ columnId: "price", value: 5, prev: 2 }, { columnId: "total", value: 35, prev: 6 }, { columnId: "count", value: 7, prev: 3 }];
    const edited = { data: [after], getRowId: (row: Item) => row.id, columns: itemColumns };
    const rollback = buildRollback<Item>({ source: "edit", ops: [{ type: "update", rowId: "a", row: after, prev: before, cells }] }, edited);
    const redo = rebaseOntoCurrent<Item>({ source: "history", ops: [{ type: "update", rowId: "a", row: after, prev: before, cells }] }, { ...edited, data: [before] });
    const rowOf = (result: DataChange<Item>) => result.ops.flatMap((op) => (op.type === "update" ? [op.row] : []))[0];
    expect(rowOf(rollback)).toEqual({ id: "a", price: 2, count: 3 });
    expect(rowOf(redo)).toEqual({ id: "a", price: 5, count: 7 });
    expect([rowOf(rollback), rowOf(redo)].map((row) => row && total(row))).toEqual([6, 35]);
    expect([before, after]).toEqual([{ id: "a", price: 2, count: 3 }, { id: "a", price: 5, count: 7 }]);
  });
});
