import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

function mount(extra: Partial<InternalSyncProps> = {}) {
  const base = {
    defaultData: ["a", "b", "c"].map((id) => ({ id, name: id })),
    columns: [{ id: "name", header: "Name", accessorKey: "name" }],
    getRowId: (r: unknown) => (r as { id: string }).id,
    ...extra,
  } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  return () => store.getState();
}

// A row drag cancels its drop when the view index identity changes, so a streamed value must keep it.
describe("the view index identity on a grid that allows row moves", () => {
  it.each([
    ["the default reorder", undefined],
    ["an immediate reorder", "immediate"],
  ] as const)("survives a streamed value with %s", (_label, reorder) => {
    const s = mount({ defaultSearchText: "a" } as Partial<InternalSyncProps>);
    const before = s().viewIndex;
    s().actions.updateCells([{ rowId: "b", columnId: "name", value: "bb" }], { source: "stream", ...(reorder ? { reorder } : {}) });
    expect(s().data[1]).toEqual({ id: "b", name: "bb" });
    expect(s().viewIndex).toBe(before);
  });

  it("changes on a page change", () => {
    const s = mount({ defaultPageSize: 2 } as Partial<InternalSyncProps>);
    const before = s().viewIndex;
    s().actions.setPage(2);
    expect(s().viewIndex).not.toBe(before);
  });
});
