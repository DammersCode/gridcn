import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string };

function makeStore(extra: Partial<InternalSyncProps> = {}) {
  return createDataGridStore({
    defaultData: [
      { id: "a", name: "Bo" },
      { id: "b", name: "Ada" },
    ],
    columns: [{ id: "name", header: "Name", accessorKey: "name" }],
    getRowId: (row: Row) => row.id,
    ...extra,
  } as unknown as InternalSyncProps);
}

describe("an explicit undefined reads as an omitted option", () => {
  it("sortState: undefined leaves the sort uncontrolled, so defaultSortState seeds it and setSortState applies", () => {
    const omitted = makeStore({ defaultSortState: [{ columnId: "name", direction: "asc" }] });
    const explicit = makeStore({ sortState: undefined, defaultSortState: [{ columnId: "name", direction: "asc" }] });
    for (const store of [omitted, explicit]) {
      expect(store.getState().sortControlled).toBe(false);
      expect(store.getState().sortState).toEqual([{ columnId: "name", direction: "asc" }]);
      store.getState().actions.setSortState([{ columnId: "name", direction: "desc" }]);
      expect(store.getState().sortState).toEqual([{ columnId: "name", direction: "desc" }]);
    }
  });

  it("setSearchText keeps a search option that the call sets to undefined", () => {
    const store = makeStore();
    store.getState().actions.setSearchText("a", { matchCase: true, wholeCell: true });
    store.getState().actions.setSearchText("a", { matchCase: undefined, wholeCell: false });
    expect(store.getState().searchOptions).toEqual({ matchCase: true, wholeCell: false, ignoreDiacritics: false });
  });
});
