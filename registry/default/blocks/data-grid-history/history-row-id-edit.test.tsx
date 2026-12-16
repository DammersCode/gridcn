import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "name", header: "Name", accessorKey: "name" },
];

/** A grid whose user renamed row "r3" to "z" through the editable id column. */
function renamed() {
  let data: readonly Row[] = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));
  let history: UseDataGridHistoryResult<Row> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;
  const onSkip = vi.fn();
  function Capture() {
    store = useDataGridRawStore();
    return null;
  }
  function Harness() {
    const h = useDataGridHistory<Row>({ onSkip });
    history = h;
    return (
      <DataGridProvider data={data} columns={columns} getRowId={(row) => row.id} plugins={[h.plugin]} onDataChange={(next) => { data = next; }}>
        <DataGridRoot aria-label="Test">
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  act(() => {
    store!.getState().actions.startEditing({ rowId: "r3", columnId: "id" });
    store!.getState().actions.commitEditing("z");
  });
  expect(data[3]!.id).toBe("z");
  return { data: () => data, history: () => history!, store: () => store!, onSkip };
}

afterEach(cleanup);

describe("history after an edit of the row id field", () => {
  it("undoes the rename", () => {
    const grid = renamed();
    act(() => grid.history().undo());
    expect(grid.onSkip).not.toHaveBeenCalled();
    expect(grid.data()[3]!.id).toBe("r3");
  });

  it("does not write an update for the old id onto the renamed row", () => {
    const grid = renamed();
    act(() => grid.store().getState().actions.commitChange({ source: "app", ops: [{ type: "update", rowId: "r3", row: { id: "r3", name: "stale" }, prev: { id: "r3", name: "n3" } }] }));
    expect(grid.data()[3]).toEqual({ id: "z", name: "n3" });
  });

  it("records an insert of the old id", () => {
    const grid = renamed();
    let added = false;
    act(() => {
      added = grid.history().record({ ops: [{ type: "insert", rowId: "r3", row: { id: "r3", name: "back" }, index: 0 }] });
    });
    expect(added).toBe(true);
    expect(grid.data()[0]).toEqual({ id: "r3", name: "back" });
  });

  it("redoes the rename after its undo", () => {
    const grid = renamed();
    act(() => grid.history().undo());
    act(() => grid.history().redo());
    expect(grid.onSkip).not.toHaveBeenCalled();
    expect(grid.data()[3]).toEqual({ id: "z", name: "n3" });
  });

  it("redoes the rename over a cold row index", () => {
    const grid = renamed();
    act(() => grid.history().undo());
    // an insert drops the row index, so the redo scans for the ids it needs
    act(() => grid.store().getState().actions.commitChange({ source: "stream", ops: [{ type: "insert", rowId: "new", row: { id: "new", name: "x" }, index: 6 }] }));
    act(() => grid.history().redo());
    expect(grid.onSkip).not.toHaveBeenCalled();
    expect(grid.data()[3]).toEqual({ id: "z", name: "n3" });
  });

  it("undoes an app update that names the id before the write", () => {
    const grid = renamed();
    act(() => {
      grid.history().record({ ops: [{ type: "update", rowId: "r1", row: { id: "y", name: "n1" }, prev: { id: "r1", name: "n1" } }] });
    });
    expect(grid.data()[1]!.id).toBe("y");
    act(() => grid.history().undo());
    expect(grid.onSkip).not.toHaveBeenCalled();
    expect(grid.data()[1]).toEqual({ id: "r1", name: "n1" });
  });

  it("refuses an edit onto an id another row holds, so an undo renames no other row", () => {
    const grid = renamed();
    act(() => {
      grid.store().getState().actions.startEditing({ rowId: "z", columnId: "id" });
      grid.store().getState().actions.commitEditing("r1");
    });
    act(() => grid.store().getState().actions.cancelEditing());
    expect(grid.data()[3]!.id).toBe("z");
    act(() => grid.history().undo());
    expect(grid.data().map((row) => row.id)).toEqual(["r0", "r1", "r2", "r3", "r4", "r5"]);
    expect(grid.data()[1]!.name).toBe("n1");
  });

  it("skips an undo of the rename while another row holds the old id, and keeps the entry", () => {
    const grid = renamed();
    act(() => grid.store().getState().actions.commitChange({ source: "stream", ops: [{ type: "insert", rowId: "r3", row: { id: "r3", name: "new" }, index: 6 }] }));
    act(() => grid.history().undo());
    expect(grid.data().map((row) => row.id)).toEqual(["r0", "r1", "r2", "z", "r4", "r5", "r3"]);
    expect(grid.onSkip).toHaveBeenCalledWith({ direction: "undo", reason: "id-taken", rowIds: ["r3"] });
    expect(grid.history().canUndo).toBe(true);
    expect(grid.store().getState().liveAnnouncement?.kind).toBe("historyIdTaken");
  });

  it("keeps an editor open on another cell of the row through the undo of its rename", () => {
    const grid = renamed();
    act(() => grid.store().getState().actions.startEditing({ rowId: "z", columnId: "name" }));
    act(() => grid.history().undo());
    expect(grid.data()[3]!.id).toBe("r3");
    expect(grid.store().getState().editing?.rowId).toBe("r3");
  });

  it("skips an insert of the new id, which data already holds", () => {
    const grid = renamed();
    let added = true;
    act(() => {
      added = grid.history().record({ ops: [{ type: "insert", rowId: "z", row: { id: "z", name: "twice" }, index: 0 }] });
    });
    expect(added).toBe(false);
    expect(grid.data().filter((row) => row.id === "z")).toHaveLength(1);
  });
});
