import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import { pasteText } from "./use-grid-clipboard";

type Row = { id: string; a: string; b: string; c: string };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
  { id: "c", header: "C", accessorKey: "c" },
];
const data: Row[] = [0, 1, 2].map((i) => ({ id: `r${i}`, a: "", b: "", c: "" }));

describe("processPaste context", () => {
  it("names the target columns and rows by id", () => {
    const seen: { columnIds: readonly string[]; rowIds: readonly string[] }[] = [];
    const store = createDataGridStore({
      data,
      columns,
      getRowId: (r: Row) => r.id,
      processPaste: ({ cells, columnIds, rowIds }) => (seen.push({ columnIds, rowIds }), cells),
    } as InternalSyncProps);
    store.getState().actions.selectCellAt({ col: 1, row: 1 });
    pasteText(store.getState(), store.getState().actions, "x\ty\tz\n1\t2\t3\n4\t5\t6", undefined, store);
    expect(seen).toEqual([{ columnIds: ["b", "c"], rowIds: ["r1", "r2"] }]);
  });
});
