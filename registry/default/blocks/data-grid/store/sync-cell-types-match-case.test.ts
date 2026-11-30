import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

describe("a sync that swaps the cell types and the filterState together", () => {
  it("marks matchCase from the new cell types", () => {
    const base = {
      data: [{ id: "a", code: "A" }],
      columns: [{ id: "code", header: "Code", accessorKey: "code", type: "strict" }],
      getRowId: (r: unknown) => (r as { id: string }).id,
      cellTypes: { strict: cellTypes.text },
    } as unknown as InternalSyncProps;
    const store = createDataGridStore(base);
    getInternalActions(store)._syncConfig(base);
    getInternalActions(store)._syncProps(base);
    const next = {
      ...base,
      cellTypes: { strict: { ...cellTypes.text, filter: { ...cellTypes.text.filter, matchCase: true } } },
      filterState: [{ filterId: "f", columnId: "code", operator: "equals", value: "A" }],
    } as unknown as InternalSyncProps;
    getInternalActions(store)._syncProps(next);
    expect(store.getState().filterState).toEqual([{ filterId: "f", columnId: "code", operator: "equals", value: "A", matchCase: true }]);
  });
});
