import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string };

const ROW_COUNT = 10_000;
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "text" }];

function countedRows() {
  const data: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r${i}`, name: `Row ${i}` }));
  const counter = { reads: 0 };
  const getRowId = (row: Row) => {
    counter.reads++;
    return row.id;
  };
  return { data, counter, getRowId };
}

// The first write builds the rowId -> data index map once; 1M rows take about 270 ms for it.
describe("the first edit after mount", () => {
  it.each([
    ["uncontrolled", false],
    ["uncontrolled with onSave", true],
  ])("reads each row id once (%s)", (_name, save) => {
    const { data, counter, getRowId } = countedRows();
    const store = createDataGridStore({ defaultData: data, columns, getRowId, ...(save ? { onSave: () => {} } : {}) } as InternalSyncProps);
    counter.reads = 0;
    store.getState().actions.startEditing({ rowId: "r2", columnId: "name" });
    store.getState().actions.commitCellEdit("Edited");
    expect((store.getState().data[2] as Row | undefined)?.name).toBe("Edited");
    expect(counter.reads).toBeLessThanOrEqual(ROW_COUNT + 10);
  });

  it("reads each row id once with controlled data, onSave, and the echoed data prop", () => {
    const { data, counter, getRowId } = countedRows();
    let echoed: readonly Row[] = data;
    const props = { data, columns, getRowId, onDataChange: (next: readonly Row[]) => (echoed = next), onSave: () => {} };
    const store = createDataGridStore(props as unknown as InternalSyncProps);
    counter.reads = 0;
    store.getState().actions.startEditing({ rowId: "r2", columnId: "name" });
    store.getState().actions.commitCellEdit("Edited");
    getInternalActions(store)._syncProps({ ...props, data: echoed } as unknown as InternalSyncProps);
    expect((store.getState().data[2] as Row | undefined)?.name).toBe("Edited");
    expect(counter.reads).toBeLessThanOrEqual(ROW_COUNT + 10);
  });
});
