import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { diffRowIndex } from "../test/row-index-diff.test-helper";
import { dataIndexAt } from "./view-rows";
import type { DataChange } from "../types";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string; parent: string | null; city: string };
const columns = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "city", header: "City", accessorKey: "city" },
];

let calls = 0;
const byId = (row: unknown) => {
  calls++;
  return (row as Row).id;
};
const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${(i * 7) % count}`, parent: i > 0 && i % 4 !== 0 ? `r${i - (i % 4)}` : null, city: `c${i % 3}` }));

function mount(extra: Record<string, unknown> = {}, count = 12) {
  const props = { data: makeRows(count), columns, getRowId: byId, onDataChange: () => {}, ...extra } as unknown as InternalSyncProps; // a test seed of the internal props
  const store = createDataGridStore(props);
  getInternalActions(store)._syncConfig(props);
  getInternalActions(store)._syncProps(props);
  getInternalActions(store)._armWrites();
  const cache = () => store.getState().dataWrite.rowIndexCache;
  return {
    store,
    props,
    warm: () => cache().resolve(store.getState().data, store.getState().getRowId),
    /** The ids the kept index answers wrongly, rebuilt from scratch. */
    stale: () => {
      const s = store.getState();
      return diffRowIndex(cache().resolve(s.data, s.getRowId), s.data, s.getRowId);
    },
  };
}

const update = (row: Row, next: Partial<Row>): DataChange<Row> => ({ source: "edit", ops: [{ type: "update", rowId: row.id, row: { ...row, ...next }, prev: row, cells: [{ columnId: "name", value: next.name, prev: row.name }] }] });

const VIEWS: Record<string, Record<string, unknown>> = {
  plain: {},
  "sorted and filtered": { sortState: [{ columnId: "name", direction: "desc" }], filterState: [{ columnId: "city", operator: "neq", value: "c1" }] },
  tree: { getParentId: (row: Row) => row.parent, expanded: true },
  grouped: { groupBy: ["city"], expanded: true },
  "server sorted": { sortMode: "server", sortState: [{ columnId: "name", direction: "asc" }] },
};

describe.each(Object.entries(VIEWS))("the row index across writes (%s view)", (_name, view) => {
  it("stays right after a cell update, an id-changing update, an insert, a delete, a move, an id swap, and a data replace", () => {
    const grid = mount(view);
    const act = (write: () => void) => {
      grid.warm();
      write();
      expect(grid.stale()).toEqual([]);
    };
    const row = (i: number) => grid.store.getState().data[i] as Row;
    const actions = () => grid.store.getState().actions;
    const viewRowOf = (dataIndex: number) => {
      const s = grid.store.getState();
      return s.viewIndex.findIndex((_, viewRow) => dataIndexAt(s, viewRow) === dataIndex);
    };
    act(() => actions().commitChange(update(row(3), { name: "x" })));
    act(() => actions().commitChange(update(row(4), { id: "moved-id" })));
    act(() => {
      actions().startEditing({ rowId: row(2).id, columnId: "id" });
      actions().commitEditing("edited-id");
    });
    act(() => actions().commitCellValue({ rowId: row(5).id, columnId: "id" }, "value-id"));
    act(() => actions().updateCells([{ rowId: row(7).id, columnId: "id", value: "streamed-id" }], { source: "stream" }));
    act(() => actions().applyCellUpdates([{ viewRowIndex: viewRowOf(8), columnId: "id", value: "pasted-id" }], { source: "paste" }));
    act(() => getInternalActions(grid.store)._deleteCellsById([row(9).id], ["id"]));
    // a headless grouped store shows no row, so only the stream write lands there
    expect([2, 5, 7, 8, 9].map((i) => row(i).id)).toEqual("groupBy" in view ? ["r2", "r5", "streamed-id", "r8", "r9"] : ["edited-id", "value-id", "streamed-id", "pasted-id", ""]);
    act(() => actions().commitChange({ source: "row-operation", ops: [{ type: "insert", rowId: "new", row: { id: "new", name: "new", parent: null, city: "c0" }, index: 2 }] }));
    act(() => actions().commitChange({ source: "row-operation", ops: [{ type: "delete", rowId: row(1).id, row: row(1), index: 1 }] }));
    act(() => actions().commitChange({ source: "row-operation", ops: [{ type: "move", rowId: row(0).id, row: row(0), from: 0, to: 5 }] }));
    act(() => actions().replaceRowIds([{ oldId: row(6).id, row: { ...row(6), id: "swapped" } }]));
    act(() => getInternalActions(grid.store)._syncProps({ ...grid.props, data: makeRows(9).reverse() }));
  });
});

describe("the row index after an edit of the id field", () => {
  it("does not let updateCells by the old id reach the renamed row", () => {
    const grid = mount();
    const actions = grid.store.getState().actions;
    actions.startEditing({ rowId: "r3", columnId: "id" });
    actions.commitEditing("z");
    actions.updateCells([{ rowId: "r3", columnId: "name", value: "stale" }], { source: "stream" });
    expect(grid.store.getState().data[3]).toMatchObject({ id: "z", name: makeRows(12)[3]!.name });
  });
});

describe("the row index after a new getRowId on the same data", () => {
  it("answers with the new ids", () => {
    const grid = mount();
    grid.warm();
    const data = grid.store.getState().data;
    getInternalActions(grid.store)._syncProps({ ...grid.props, data, getRowId: (row: unknown) => `k-${(row as Row).id}` });
    const s = grid.store.getState();
    expect(s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, "k-r3")).toBe(3);
    expect(grid.stale()).toEqual([]);
  });
});

describe("row ids read per write at 100k rows", () => {
  it("reads only the written rows' ids for an update-only commitChange on a warm index", () => {
    const grid = mount({}, 100_000);
    grid.warm();
    const last = grid.store.getState().data[99_999] as Row;
    calls = 0;
    grid.store.getState().actions.commitChange(update(last, { name: "x" }));
    expect(calls).toBeLessThanOrEqual(4);
    expect(grid.stale()).toEqual([]);
  });
});
