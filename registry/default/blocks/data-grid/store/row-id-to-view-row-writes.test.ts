import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { selectRowIdToViewRow } from "./hooks";
import { rowIdsAtViewRows } from "./view-rows";
import type { DataGridActions } from "./action-types";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string };
const columns = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "name", header: "Name", accessorKey: "name" },
];
let idReads = 0;
const byId = (row: unknown) => {
  idReads++;
  return (row as Row).id;
};
const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));

function mount(count = 8) {
  const props = { data: makeRows(count), columns, getRowId: byId, onDataChange: () => {} } as unknown as InternalSyncProps; // a test seed of the internal props
  const store = createDataGridStore(props);
  getInternalActions(store)._syncConfig(props);
  getInternalActions(store)._syncProps(props);
  getInternalActions(store)._armWrites();
  return store;
}

const RENAMES: Record<string, (actions: DataGridActions, store: ReturnType<typeof mount>) => void> = {
  "cell edit": (actions) => {
    actions.startEditing({ rowId: "r3", columnId: "id" });
    actions.commitEditing("z");
  },
  commitCellValue: (actions) => actions.commitCellValue({ rowId: "r3", columnId: "id" }, "z"),
  updateCells: (actions) => actions.updateCells([{ rowId: "r3", columnId: "id", value: "z" }], { source: "stream" }),
  "applyCellUpdates (paste)": (actions) => actions.applyCellUpdates([{ viewRowIndex: 3, columnId: "id", value: "z" }], { source: "paste" }),
  "update-only commitChange": (actions) => actions.commitChange({ source: "app", ops: [{ type: "update", rowId: "r3", row: { id: "z", name: "n3" }, prev: { id: "r3", name: "n3" } }] }),
  clear: (_actions, store) => getInternalActions(store)._deleteCellsById(["r3"], ["id"]),
};

describe.each(Object.entries(RENAMES))("the rowId -> view row map after an id edit by %s", (_name, rename) => {
  it("maps the new id and drops the old one", () => {
    const store = mount();
    expect(selectRowIdToViewRow(store.getState()).get("r3")).toBe(3);
    const version = store.getState().rowIdentityVersion;
    rename(store.getState().actions, store);
    const s = store.getState();
    const newId = (s.data[3] as Row).id;
    expect(newId).not.toBe("r3");
    const map = selectRowIdToViewRow(s);
    expect(map.get(newId)).toBe(3);
    expect(map.has("r3")).toBe(false);
    expect(rowIdsAtViewRows(s, [2, 3], (index) => `hole-${index}`)).toEqual(["r2", newId]);
    expect(s.rowIdentityVersion).toBe(version + 1);
  });
});

describe("a value-only stream tick that keeps every id", () => {
  it("keeps rowIdentityVersion and the map, and reads ids of the written rows only", () => {
    const store = mount(10_000);
    store.getState().actions.updateCells([{ rowId: "r1", columnId: "name", value: "warm" }], { source: "stream" });
    const before = selectRowIdToViewRow(store.getState());
    const version = store.getState().rowIdentityVersion;
    idReads = 0;
    store.getState().actions.updateCells([{ rowId: "r3", columnId: "name", value: "x" }, { rowId: "r5", columnId: "name", value: "y" }], { source: "stream" });
    const s = store.getState();
    expect((s.data[3] as Row).name).toBe("x");
    expect(s.rowIdentityVersion).toBe(version);
    expect(selectRowIdToViewRow(s)).toBe(before);
    // a handful of id reads per written row, never one per loaded row
    expect(idReads).toBeLessThanOrEqual(10);
  });
});
