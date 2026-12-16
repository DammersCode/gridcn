import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

function mount(data: { id: string; name: string }[]) {
  const base = {
    defaultData: data,
    columns: [{ id: "name", header: "Name", accessorKey: "name" }],
    getRowId: (r: unknown) => (r as { id: string }).id,
  } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  return () => store.getState();
}

describe("select all and a row check outside the view", () => {
  it("selects nothing in a grid without rows", () => {
    const s = mount([]);
    s().actions.selectAll();
    expect(s().selection.current).toBeNull();
  });

  it("ignores setRowCheckedAt for an index outside the view", () => {
    const s = mount([{ id: "a", name: "a" }]);
    s().actions.setRowCheckedAt(5, true);
    s().actions.setRowCheckedAt(-1, true);
    expect(s().selection.rows.length).toBe(0);
  });
});
