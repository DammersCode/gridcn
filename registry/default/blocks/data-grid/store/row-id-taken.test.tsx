import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, GridValidationErrorEvent } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { cellErrorKey, flashCellKey } from "./compute";
import { getInternalActions } from "./internal-actions";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "name", header: "Name", accessorKey: "name" },
];

function mount(props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  const onValidationError = vi.fn<(event: GridValidationErrorEvent) => void>();
  const onDataChange = vi.fn();
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, name: `n${i}` }))} onValidationError={onValidationError} onDataChange={onDataChange} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  const state = () => api!.getState();
  return { store: () => api!, state, setState: (partial: Partial<DataGridStoreState>) => api!.setState(partial), ids: () => (state().data as Row[]).map((row) => row.id), onValidationError, onDataChange };
}

describe("a value write onto a row id another row holds", () => {
  it("rejects the edit with labels.grid.rowIdTaken and keeps the editor open", () => {
    const grid = mount();
    act(() => {
      grid.state().actions.startEditing({ rowId: "r3", columnId: "id" });
      grid.state().actions.commitEditing("r1");
    });
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "r3"]);
    expect(grid.state().editingError).toBe(grid.state().labels.grid.rowIdTaken);
    expect(grid.onDataChange).not.toHaveBeenCalled();
  });

  it("refuses the pasted cell and reports it, and writes the other cells", async () => {
    const grid = mount();
    act(() => grid.state().actions.applyCellUpdates([{ viewRowIndex: 3, columnId: "id", value: "r0" }, { viewRowIndex: 3, columnId: "name", value: "x" }, { viewRowIndex: 2, columnId: "id", value: "q" }], { source: "paste" }));
    await act(async () => {});
    expect(grid.ids()).toEqual(["r0", "r1", "q", "r3"]);
    expect((grid.state().data as Row[])[3]!.name).toBe("x");
    expect(grid.onValidationError).toHaveBeenCalledWith({ source: "paste", rejected: [{ rowId: "r3", columnId: "id", viewRowIndex: 3, value: "r0", message: grid.state().labels.grid.rowIdTaken }] });
  });

  it("refuses a cut that empties the id cells of two rows for the second row", async () => {
    const grid = mount();
    act(() => getInternalActions(grid.store())._deleteCellsById(["r1", "r2"], ["id"]));
    await act(async () => {});
    expect(grid.ids()).toEqual(["r0", "", "r2", "r3"]);
    expect(grid.onValidationError).toHaveBeenCalledWith({ source: "cut", rejected: [{ rowId: "r2", columnId: "id", viewRowIndex: 2, value: "", message: grid.state().labels.grid.rowIdTaken }] });
  });

  it("lets one row of a batch take a new id and refuses a second row that claims it", async () => {
    const grid = mount();
    act(() => grid.state().actions.applyCellUpdates([{ viewRowIndex: 1, columnId: "id", value: "q" }, { viewRowIndex: 2, columnId: "id", value: "q" }], { source: "paste" }));
    await act(async () => {});
    expect(grid.ids()).toEqual(["r0", "q", "r2", "r3"]);
  });

  it("skips an updateCells patch with reason id-taken", () => {
    const grid = mount();
    let verdict: ReturnType<DataGridStoreState["actions"]["updateCells"]> | undefined;
    act(() => {
      verdict = grid.state().actions.updateCells([{ rowId: "r3", columnId: "id", value: "r2" }, { rowId: "r1", columnId: "name", value: "y" }], { source: "edit" });
    });
    expect(verdict?.skipped).toEqual([{ patchIndex: 0, reason: "id-taken" }]);
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "r3"]);
    expect((grid.state().data as Row[])[1]!.name).toBe("y");
  });

  it("drops a commitChange update that takes another row's id and applies the rest", () => {
    const grid = mount();
    act(() => grid.state().actions.commitChange({ source: "app", ops: [
      { type: "update", rowId: "r3", row: { id: "r1", name: "n3" }, prev: { id: "r3", name: "n3" } },
      { type: "update", rowId: "r2", row: { id: "r2", name: "x" }, prev: { id: "r2", name: "n2" } },
      { type: "insert", rowId: "r4", row: { id: "r4", name: "n4" }, index: 4 },
      { type: "update", rowId: "r0", row: { id: "r4", name: "n0" }, prev: { id: "r0", name: "n0" } },
    ] }));
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "r3", "r4"]);
    expect((grid.state().data as Row[])[2]!.name).toBe("x");
  });

  it("lets a commitChange update take the id of a row the same change deletes", () => {
    const grid = mount();
    act(() => grid.state().actions.commitChange({ source: "app", ops: [
      { type: "delete", rowId: "r1", row: { id: "r1", name: "n1" }, index: 1 },
      { type: "update", rowId: "r3", row: { id: "r1", name: "n3" }, prev: { id: "r3", name: "n3" } },
    ] }));
    expect(grid.ids()).toEqual(["r0", "r2", "r1"]);
  });
});

describe("a commitChange that renames a row", () => {
  const rename = (rowId: string, to: string, name: string) => ({ type: "update" as const, rowId, row: { id: to, name }, prev: { id: rowId, name }, cells: [{ columnId: "id", value: to, prev: rowId }] });

  it("keeps the validateRow keys of a row a stream change renames, so a later fix clears its flag", () => {
    const grid = mount({ validateRow: (row: Row) => (row.name === "bad" && row.id.startsWith("r") ? { name: "no" } : null) });
    act(() => grid.state().actions.commitCellValue({ rowId: "r3", columnId: "name" }, "bad"));
    expect(grid.state().cellErrors.get(cellErrorKey("r3", "name"))).toBe("no");
    act(() => grid.state().actions.commitChange({ source: "stream", ops: [rename("r3", "z", "bad")] }));
    expect([...grid.state().cellErrors]).toEqual([[cellErrorKey("z", "name"), "no"]]);
    // the next verdict of the row clears the flag that validateRow set under the old id
    act(() => grid.state().actions.commitCellValue({ rowId: "z", columnId: "id" }, "w"));
    expect(grid.state().cellErrors.size).toBe(0);
  });

  it("moves a checked row that a filter hides when the change also inserts a row", () => {
    const grid = mount();
    act(() => grid.setState({ hiddenCheckedRowIds: new Set(["r3"]) }));
    act(() => grid.state().actions.commitChange({ source: "app", ops: [{ type: "insert", rowId: "n", row: { id: "n", name: "x" }, index: 4 }, rename("r3", "z", "n3")] }));
    expect([...grid.state().hiddenCheckedRowIds]).toEqual(["z"]);
  });

  it("keeps an open edit of another cell of the renamed row on the row", () => {
    const grid = mount();
    act(() => grid.state().actions.startEditing({ rowId: "r3", columnId: "name" }));
    act(() => grid.state().actions.commitChange({ source: "app", ops: [rename("r3", "z", "n3")] }));
    expect(grid.state().editing?.rowId).toBe("z");
  });
});

describe("a value write that renames a row", () => {
  it("keeps the flash of the other cells of an updateCells batch", () => {
    const grid = mount();
    act(() => {
      grid.state().actions.updateCells([{ rowId: "r3", columnId: "id", value: "z" }, { rowId: "r1", columnId: "name", value: "y" }], { source: "stream", flash: true });
    });
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "z"]);
    expect(grid.state().flashingCells.has(flashCellKey("r1", "name"))).toBe(true);
  });

  it("drops the old-id flash of a renamed row when a flashing batch renames it", () => {
    const grid = mount();
    act(() => {
      grid.state().actions.updateCells([{ rowId: "r3", columnId: "name", value: "a" }], { source: "stream", flash: true });
    });
    expect(grid.state().flashingCells.has(flashCellKey("r3", "name"))).toBe(true);
    act(() => {
      grid.state().actions.updateCells([{ rowId: "r3", columnId: "id", value: "z" }, { rowId: "r3", columnId: "name", value: "b" }], { source: "stream", flash: true });
    });
    expect(grid.state().flashingCells.has(flashCellKey("r3", "name"))).toBe(false);
    expect(grid.state().flashingCells.has(flashCellKey("z", "name"))).toBe(true);
  });

  it("keys the warn flag of an async schema by the new id of the renamed row", async () => {
    const schema = { "~standard": { version: 1 as const, vendor: "test", validate: async (value: unknown) => (value === "bad" ? { issues: [{ message: "no" }] } : { value }) } };
    const grid = mount({ columns: [columns[0]!, { id: "name", header: "Name", accessorKey: "name", validationMode: "warn", validate: schema }] });
    let settled: Promise<unknown> | undefined;
    act(() => {
      settled = grid.state().actions.updateCells([{ rowId: "r3", columnId: "id", value: "z" }, { rowId: "r3", columnId: "name", value: "bad" }], { source: "edit" }).settled;
    });
    await act(async () => void (await settled));
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "z"]);
    expect([...grid.state().cellErrors]).toEqual([[cellErrorKey("z", "name"), "no"]]);
  });

  it("keys the flash and the warn flag of the renamed row by its new id", () => {
    const warnColumns: readonly ColumnDef<Row, unknown>[] = [columns[0]!, { id: "name", header: "Name", accessorKey: "name", validationMode: "warn", validate: (value) => (value === "bad" ? "no" : null) }];
    const grid = mount({ columns: warnColumns });
    act(() => {
      grid.state().actions.updateCells([{ rowId: "r3", columnId: "id", value: "z" }, { rowId: "r3", columnId: "name", value: "bad" }], { source: "edit", flash: true });
    });
    expect(grid.state().flashingCells.has(flashCellKey("z", "name"))).toBe(true);
    expect([...grid.state().cellErrors]).toEqual([[cellErrorKey("z", "name"), "no"]]);
  });

  it("clears the error of the written id cell on a commitChange rename", () => {
    const grid = mount();
    act(() => grid.setState({ cellErrors: new Map([[cellErrorKey("r3", "id"), "bad"], [cellErrorKey("r3", "name"), "kept"]]) }));
    act(() => grid.state().actions.commitChange({ source: "app", ops: [{ type: "update", rowId: "r3", row: { id: "z", name: "n3" }, prev: { id: "r3", name: "n3" }, cells: [{ columnId: "id", value: "z", prev: "r3" }] }] }));
    expect([...grid.state().cellErrors]).toEqual([[cellErrorKey("z", "name"), "kept"]]);
  });

  it("reverts a refused save of the id edit onto the old id, and reports the refusal", async () => {
    let refuse: (reason: unknown) => void = () => {};
    const onError = vi.fn();
    vi.stubGlobal("reportError", vi.fn());
    const grid = mount({ onSave: () => new Promise((_, reject) => { refuse = reject; }), onError });
    act(() => grid.state().actions.commitCellValue({ rowId: "r3", columnId: "id" }, "z"));
    expect(grid.state().saveStatus.get("z")).toBe("saving");
    await act(async () => refuse(new Error("no")));
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "r3"]);
    expect([...grid.state().saveStatus.values()]).toEqual(["failed"]);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "save-refused" }));
    vi.unstubAllGlobals();
  });
});
