import { describe, expect, it, vi } from "vitest";
import { ALL_MODES, mountMode } from "./modes";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";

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
});
