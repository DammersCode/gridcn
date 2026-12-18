import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { handleMoveBlock } from "./row-moves";
import { viewFiltersOf } from "./view-filters";
import type { InternalSyncProps } from "./types";

vi.mock("./view-filters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./view-filters")>();
  return { ...actual, viewFiltersOf: vi.fn(actual.viewFiltersOf) };
});

type Row = { id: string; name: string };

function makeStore() {
  return createDataGridStore({
    defaultData: [
      { id: "a", name: "apple" },
      { id: "b", name: "banana" },
      { id: "c", name: "cherry" },
    ],
    columns: [{ id: "name", header: "Name", accessorKey: "name" }],
    getRowId: (row: Row) => row.id,
    searchMode: "filter",
  } as unknown as InternalSyncProps);
}

describe("the drag handle move block", () => {
  it("does not rebuild the view filters on a write that leaves them alone", () => {
    const store = makeStore();
    const before = store.getState();
    expect(handleMoveBlock(before)).toBe(null);
    store.getState().actions.setRowChecked("b", true);
    expect(store.getState()).not.toBe(before);
    const calls = vi.mocked(viewFiltersOf).mock.calls.length;

    expect(handleMoveBlock(store.getState())).toBe(null);
    expect(handleMoveBlock(store.getState())).toBe(null);

    expect(vi.mocked(viewFiltersOf).mock.calls.length - calls).toBe(0);
  });

  it("blocks again once a search narrows the view", () => {
    const store = makeStore();
    expect(handleMoveBlock(store.getState())).toBe(null);
    store.getState().actions.setSearchText("an");
    expect(handleMoveBlock(store.getState())).toBe("view-ordered");
    store.getState().actions.setSearchText("");
    expect(handleMoveBlock(store.getState())).toBe(null);
  });

  it("blocks a read-only grid before it looks at the view order", () => {
    const store = makeStore();
    store.setState({ readOnly: true, sortState: [{ columnId: "name", direction: "asc" }] });
    expect(handleMoveBlock(store.getState())).toBe("readOnly");
  });
});
