import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { ColumnLayout } from "../column-layout-types";
import type { InternalSyncProps } from "./types";

describe("the column layout echo queue", () => {
  it("forgets the oldest emitted layouts when a controlled app never feeds them back", () => {
    const emitted: Partial<ColumnLayout>[] = [];
    const props = {
      defaultData: [{ id: "1" }],
      columns: [{ id: "a", header: "A", accessorKey: "a" }],
      getRowId: (r: unknown) => (r as { id: string }).id,
      columnLayout: {},
      onColumnLayoutChange: (layout: Partial<ColumnLayout>) => emitted.push(layout),
    } as unknown as InternalSyncProps;
    const store = createDataGridStore(props);
    getInternalActions(store)._syncConfig(props);
    getInternalActions(store)._syncProps(props);
    for (let width = 100; width < 1100; width++) store.getState().actions.setColumnWidth("a", width);
    const widthAfter = (echo: Partial<ColumnLayout>) => {
      getInternalActions(store)._syncProps({ ...props, columnLayout: echo } as InternalSyncProps);
      return store.getState().columnWidths["a"];
    };
    expect(widthAfter(emitted[0]!)).toBe(100);
  });
});
