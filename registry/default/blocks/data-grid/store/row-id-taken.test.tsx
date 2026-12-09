import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, GridValidationErrorEvent } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { cellErrorKey, flashCellKey } from "./compute";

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
  return { state, setState: (partial: Partial<DataGridStoreState>) => api!.setState(partial), ids: () => (state().data as Row[]).map((row) => row.id), onValidationError, onDataChange };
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
