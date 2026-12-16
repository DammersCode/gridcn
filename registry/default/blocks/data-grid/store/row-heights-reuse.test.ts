import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; n: number; tall?: boolean };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const COUNT = 300;
const makeRows = (): Row[] => Array.from({ length: COUNT }, (_, i) => ({ id: `r${i}`, n: i }));
const props = { columns, getRowId: (row: Row) => row.id, getRowHeight: (row: Row) => (row.tall ? 80 : 40), detail: detailRows, renderDetail: () => null, detailHeight: (_: Row, i: number) => 60 + (i % 3) * 20 };

const layout = (s: DataGridStoreState) => {
  const g = s.rowGeometry;
  return Array.from({ length: g.count + 1 }, (_, i) => [g.offsetOf(i), g.heightOf(i), g.detailOf(i), g.ariaIndexOf(i)]);
};

function fresh(data: Row[], open: string[]) {
  const store = createDataGridStore({ ...props, defaultData: data, defaultDetailExpanded: { mode: "collapsed", ids: open } } as unknown as InternalSyncProps);
  return layout(store.getState());
}

describe("row geometry after small changes", () => {
  it("matches a fresh build after detail toggles and height edits", () => {
    const store = createDataGridStore({ ...props, defaultData: makeRows() } as unknown as InternalSyncProps);
    const { actions } = store.getState();
    const open = new Set<string>();
    const toggle = (id: string) => {
      actions.toggleDetail(id);
      if (!open.delete(id)) open.add(id);
    };
    for (const id of ["r150", "r10", "r290", "r150", "r0", "r299"]) {
      toggle(id);
      expect(layout(store.getState())).toEqual(fresh(store.getState().data as Row[], [...open]));
    }
    for (const id of ["r40", "r41", "r200"]) {
      store.getState().actions.updateCells([{ rowId: id, columnId: "n", value: 1 }], { source: "stream" });
      const data = (store.getState().data as Row[]).map((row) => (row.id === id ? { ...row, tall: true } : row));
      store.getState().actions.commitChange({ source: "app", ops: [{ type: "update", rowId: id, row: data.find((row) => row.id === id)!, prev: (store.getState().data as Row[]).find((row) => row.id === id)! }] });
      expect(layout(store.getState())).toEqual(fresh(store.getState().data as Row[], [...open]));
    }
  });
});
