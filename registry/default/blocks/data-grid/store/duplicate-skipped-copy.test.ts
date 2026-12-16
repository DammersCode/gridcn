import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string };

describe("a duplicate whose duplicateRow skips a source", () => {
  it("shifts the checked rows only by the copies that landed", () => {
    const base = {
      defaultData: ["a", "b", "c", "d"].map((id) => ({ id, name: id })),
      columns: [{ id: "name", header: "Name", accessorKey: "name" }],
      getRowId: (r: unknown) => (r as Row).id,
      duplicateRow: (row: Row) => (row.id === "a" ? undefined : { ...row, id: `${row.id}-copy` }),
    } as unknown as InternalSyncProps;
    const store = createDataGridStore(base);
    getInternalActions(store)._syncConfig(base);
    getInternalActions(store)._syncProps(base);
    getInternalActions(store)._armWrites();
    const s = () => store.getState();
    s().actions.setRowCheckedAt(3, true);
    s().actions.duplicateRowsAt([0, 2]);
    expect((s().data as Row[]).map((row) => row.id)).toEqual(["a", "b", "c", "c-copy", "d"]);
    expect(s().selection.rows.toArray().map((viewRow) => (s().data[viewRow] as Row).id)).toEqual(["d"]);
  });
});
