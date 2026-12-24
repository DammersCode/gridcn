import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ColumnDef, ColumnInsertAt, DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { pasteText } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { ALL_MODES, columns, mountMode, type Row } from "./modes";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";

const extraOf = (row: object, index: number): unknown => Object.entries(row).find(([key]) => key === `x${index}`)?.[1];

/** The rows the app gets to save: a server mode reloads after them, and the rows of its answer win. */
const writtenRows = (changes: readonly DataChange<Row>[]): Row[] => changes.flatMap((change) => change.ops.flatMap((op) => (op.type === "insert" || op.type === "update" ? [op.row] : [])));

describe.each(ALL_MODES)("spreadsheet editing in mode %s", (mode) => {
  const typeRow = async (rowsBefore: "unsorted" | "sorted") => {
    const grid = await mountMode(mode, { props: { spareRow: true } });
    if (rowsBefore === "sorted") grid.setSortState([{ columnId: "n", direction: "desc" }]);
    if (mode === "PC") grid.goToPage(2);
    const row = grid.state().viewIndex.length;
    grid.act(() => grid.state().actions.startEditingAt({ row, col: 0 }, "T"));
    grid.act(() => grid.state().actions.commitEditing("Typed"));
    return grid;
  };

  it.each(["unsorted", "sorted"] as const)("a typed value in the spare row adds one row to %s rows", async (rowsBefore) => {
    const grid = await typeRow(rowsBefore);
    expect(grid.changes.map((change) => change.ops.map((op) => op.type))).toEqual([["insert"]]);
    expect(grid.cell("new0", "name")).toBe("Typed");
  });

  it("columnActions gets each column change and the grid keeps its columns", async () => {
    const calls = { insert: vi.fn(), rename: vi.fn(), remove: vi.fn(), move: vi.fn() };
    const grid = await mountMode(mode, { props: { columnActions: calls } });
    const internal = getInternalActions(grid.store());
    grid.act(() => internal._insertColumn("name", "right"));
    await grid.settle();
    grid.act(() => internal._renameColumn("n", "Number"));
    await grid.settle();
    grid.act(() => internal._removeColumns(["n"]));
    await grid.settle();
    expect(calls.insert).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }), expect.anything());
    expect(calls.rename).toHaveBeenCalledWith("n", "Number", expect.anything());
    expect(calls.remove).toHaveBeenCalledWith(["n"], expect.anything());
    expect(grid.state().columns.map((c) => c.id)).toEqual(["name", "n"]);
  });

  describe("blank rows and columns", () => {
    const sheet = async (sorted: boolean) => {
      const counts: number[] = [];
      const useExtra = () => {
        const [shown, setShown] = useState<ColumnDef<Row, unknown>[]>([...columns]);
        const insert = ({ index, count }: ColumnInsertAt<Row>) => {
          counts.push(count);
          const added = Array.from({ length: count }, (_, i): ColumnDef<Row, unknown> => ({ id: `x${index + i}`, header: "New", accessorFn: (row) => extraOf(row, index + i), setValue: (row, value) => ({ ...row, [`x${index + i}`]: value }) }));
          setShown((prev) => prev.toSpliced(index, 0, ...added));
        };
        return { columns: shown, spareRow: "grow", spareColumn: "grow", columnActions: { insert } };
      };
      const grid = await mountMode(mode, { useExtra });
      if (sorted) grid.setSortState([{ columnId: "n", direction: "desc" }]);
      if (mode === "PC") grid.goToPage(2);
      const settle = async () => {
        for (let i = 0; i < 6; i++) await grid.settle();
      };
      await settle();
      return { grid, counts, settle, rows: grid.state().viewIndex.length };
    };

    it.each([false, true])("a text in the second blank row and column adds both up to it as one change (sorted: %s)", async (sorted) => {
      const { grid, counts, settle, rows } = await sheet(sorted);
      grid.act(() => grid.state().actions.startEditingAt({ row: rows + 1, col: 3 }, "x"));
      grid.act(() => getInternalActions(grid.store())._commitBlankEdit("x"));
      await settle();
      expect([counts, grid.changes.map((change) => change.ops.map((op) => op.type))]).toEqual([[2], [["insert", "insert"]]]);
      expect(writtenRows(grid.changes).map((row) => extraOf(row, 3))).toEqual([undefined, "x"]);
      expect(grid.state().columns.map((column) => column.id)).toEqual(["name", "n", "x2", "x3"]);
    });

    it("a paste from the last cell adds the rows and columns it needs as one change", async () => {
      const { grid, counts, settle, rows } = await sheet(false);
      grid.act(() => grid.state().actions.selectCellAt({ row: rows - 1, col: 1 }));
      grid.act(() => void pasteText(grid.state(), grid.state().actions, "7\ta\n8\tb", undefined, grid.store()));
      await settle();
      expect([counts, grid.changes.length]).toEqual([[1], 1]);
      // the insert comes first in the operations
      expect(writtenRows(grid.changes).map((row) => [row.n, extraOf(row, 2)])).toEqual([[8, "b"], [7, "a"]]);
    });
  });
});
