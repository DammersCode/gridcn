import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./data-write", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./data-write")>();
  return { ...actual, createDataWriteActions: vi.fn(actual.createDataWriteActions) };
});
vi.mock("./check-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./check-actions")>();
  return { ...actual, createCheckActions: vi.fn(actual.createCheckActions) };
});
vi.mock("./group-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./group-actions")>();
  return { ...actual, createGroupActions: vi.fn(actual.createGroupActions) };
});
vi.mock("./search-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./search-actions")>();
  return { ...actual, createSearchActions: vi.fn(actual.createSearchActions) };
});

const { createDataWriteActions } = await import("./data-write");
const { createCheckActions } = await import("./check-actions");
const { createGroupActions } = await import("./group-actions");
const { createSearchActions } = await import("./search-actions");
const { createDataGridStore } = await import("./create-store");
const { getInternalActions } = await import("./internal-actions");
const { DataGrid } = await import("../data-grid");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount() {
  const props = {
    defaultData: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    columns: [{ id: "name", header: "Name", accessorKey: "name" }],
    getRowId: (_row: unknown, index: number) => String(index),
    enableRowSelection: true,
  };
  const store = createDataGridStore(props);
  getInternalActions(store)._syncConfig(props);
  getInternalActions(store)._syncProps(props);
  getInternalActions(store)._armWrites();
  return store;
}

describe("action factories of features a grid has not used", () => {
  it("are not built when the grid mounts", () => {
    mount();
    expect(createDataWriteActions).not.toHaveBeenCalled();
    expect(createCheckActions).not.toHaveBeenCalled();
    expect(createGroupActions).not.toHaveBeenCalled();
    expect(createSearchActions).not.toHaveBeenCalled();
  });

  it("are built once, on the first call of one of their actions", () => {
    const store = mount();
    const { actions } = store.getState();
    actions.commitCellValueAt({ row: 0, col: 0 }, "Z");
    actions.commitCellValueAt({ row: 1, col: 0 }, "Y");
    actions.setRowChecked("0", true);
    actions.setRowCheckedAt(1, true);
    actions.setGroupBy(["name"]);
    actions.setGroupBy([]);
    actions.setSearchText("Z");
    actions.setSearchText("");
    expect(createDataWriteActions).toHaveBeenCalledTimes(1);
    expect(createCheckActions).toHaveBeenCalledTimes(1);
    expect(createGroupActions).toHaveBeenCalledTimes(1);
    expect(createSearchActions).toHaveBeenCalledTimes(1);
    expect(store.getState().actions).toBe(actions);
  });

  it("act through the lazy actions as through the built ones", () => {
    const store = mount();
    const { actions } = store.getState();
    actions.commitCellValueAt({ row: 0, col: 0 }, "Z");
    expect(store.getState().data).toEqual([{ id: "a", name: "Z" }, { id: "b", name: "B" }]);
    actions.setRowChecked("1", true);
    expect(store.getState().selection.rows.hasIndex(1)).toBe(true);
    actions.setSearchText("B");
    expect(store.getState().searchText).toBe("B");
  });

  it("are not built by a dispose before the first write, and a write after the re-arm builds the write cluster once", () => {
    const store = mount();
    expect(() => getInternalActions(store)._disposeWrites()).not.toThrow();
    expect(createDataWriteActions).not.toHaveBeenCalled();
    getInternalActions(store)._armWrites();
    store.getState().actions.commitCellValueAt({ row: 0, col: 0 }, "Z");
    expect(createDataWriteActions).toHaveBeenCalledTimes(1);
    expect(store.getState().dataWrite.trackWrite).not.toBeNull();
    expect(store.getState().dataWrite.abortConflicts).not.toBeNull();
  });

  it("are not built when a rendered grid mounts", () => {
    render(<DataGrid aria-label="Rows" data={[{ id: "a", name: "A" }]} columns={[{ id: "name", header: "Name", accessorKey: "name" }]} getRowId={(row: { id: string; name: string }) => row.id} />);
    expect(createDataWriteActions).not.toHaveBeenCalled();
    expect(createCheckActions).not.toHaveBeenCalled();
    expect(createGroupActions).not.toHaveBeenCalled();
    expect(createSearchActions).not.toHaveBeenCalled();
  });
});
