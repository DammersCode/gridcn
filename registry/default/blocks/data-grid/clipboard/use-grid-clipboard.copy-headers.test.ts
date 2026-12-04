import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import { copyCells } from "./use-grid-clipboard";
import { resolveCopyScope } from "./copy-scope";
import { serializeCells } from "./serialize-cells";

type Row = { id: string; name: string; qty: number };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "=Qty", accessorKey: "qty", type: "number" },
  { id: "note", header: "Note", accessorKey: "name" },
];
const data: Row[] = [{ id: "a", name: "Ann", qty: 1 }, { id: "b", name: "Bob", qty: 2 }];

function copied(copyHeaders: boolean | undefined, select: (store: ReturnType<typeof makeStore>) => void) {
  const store = makeStore(copyHeaders);
  select(store);
  const s = store.getState();
  return copyCells(store as never, s, resolveCopyScope(s)!);
}
const makeStore = (copyHeaders: boolean | undefined) => createDataGridStore({ data, columns, getRowId: (r: Row) => r.id, copyHeaders } as unknown as InternalSyncProps);

describe("copyHeaders", () => {
  it("copies the cells only by default", () => {
    expect(copied(undefined, (store) => store.getState().actions.selectCellAt({ col: 0, row: 0 }))).toEqual([["Ann"]]);
  });

  it("puts the headers of the copied columns on the first row", () => {
    const store = makeStore(true);
    store.getState().actions.selectCellAt({ col: 1, row: 0 });
    store.getState().actions.extendToAt({ col: 2, row: 1 });
    const s = store.getState();
    expect(copyCells(store as never, s, resolveCopyScope(s)!)).toEqual([["=Qty", "Note"], ["1", "Ann"], ["2", "Bob"]]);
  });

  it("puts the header of every column on a whole-row copy", () => {
    const store = makeStore(true);
    store.getState().actions.selectRowAt(0);
    const s = store.getState();
    expect(copyCells(store as never, s, resolveCopyScope(s)!)[0]).toEqual(["Name", "=Qty", "Note"]);
  });

  it("guards a formula-like header as it guards a cell", () => {
    const rows = copied(true, (store) => store.getState().actions.selectCellAt({ col: 1, row: 0 }));
    expect(serializeCells(rows, { sanitizeFormulas: true }).text).toBe("'=Qty\n1");
  });

  it("puts the headers in the first row of the HTML table", () => {
    const rows = copied(true, (store) => store.getState().actions.selectCellAt({ col: 1, row: 0 }));
    const { html } = serializeCells(rows, { sanitizeFormulas: true });
    expect(html).toContain("'=Qty");
    expect(html.indexOf("'=Qty")).toBeLessThan(html.indexOf(">1<"));
  });
});
