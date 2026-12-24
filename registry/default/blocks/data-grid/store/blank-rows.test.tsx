import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { getInternalActions } from "./internal-actions";
import { lastCursorRow, spareRowMode } from "./spare-row-view";
import { pasteText } from "../clipboard/use-grid-clipboard";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import type { GridAction } from "../types";

type Row = { id: string; name: string; n: number };
const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
];
const rows: Row[] = [
  { id: "r0", name: "c", n: 3 },
  { id: "r1", name: "a", n: 1 },
];

function mount(extra: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  let next = 0;
  const createRow = vi.fn((_index: number): Row | Promise<Row> => ({ id: `new${next++}`, name: "", n: 0 }));
  const changes: DataChange<Row>[] = [];
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const tree = (props: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(r: Row) => r.id} spareRow="grow" createRow={createRow} onDataChange={(_next, change) => changes.push(change)} {...props}>
      <Probe />
    </DataGridProvider>
  );
  const { rerender } = render(tree(extra));
  const store = api!;
  const press = (action: GridAction) =>
    act(() => dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));
  return {
    store,
    createRow,
    changes,
    press,
    names: () => store.getState().viewIndex.map((i) => (store.getState().data[i] as Row).name),
    select: (row: number, col = 0) => act(() => store.getState().actions.selectCellAt({ row, col })),
    move: (dy: number) => act(() => getInternalActions(store)._moveActiveCell({ dx: 0, dy })),
    type: (row: number, text: string, movement?: { dx: number; dy: number }) => {
      act(() => store.getState().actions.startEditingAt({ row, col: 0 }, text));
      act(() => store.getState().actions.commitEditing(text, movement));
    },
    setProps: (props: Partial<DataGridSyncProps<Row>>) => rerender(tree({ ...extra, ...props })),
  };
}

const blanks = (s: DataGridStoreState) => lastCursorRow(s) - s.viewIndex.length + 1;

describe("the blank rows of spareRow", () => {
  it.each([
    [3, 3],
    [2.9, 2],
    [5000, 1000],
    ["grow", 50],
    [true, 1],
    ["inline", 1],
  ] as const)("spareRow %s gives %i blank rows", (spareRow, count) => {
    expect(blanks(mount({ spareRow }).store.getState())).toBe(count);
  });

  it.each([0, -2, Number.NaN])("spareRow %s gives none", (spareRow) => {
    expect(spareRowMode(mount({ spareRow }).store.getState())).toBeNull();
  });

  it.each([3, "grow"] as const)("spareRow %s draws after the last row, never stuck", (spareRow) => {
    expect(spareRowMode(mount({ spareRow }).store.getState())).toBe("inline");
  });

  it("grow adds 50 rows when the cursor comes within 10 rows of the end, and stops at 1,000", () => {
    const { store, move } = mount();
    move(41);
    expect([store.getState().activeCell?.row, blanks(store.getState())]).toEqual([41, 50]);
    move(1);
    expect([store.getState().activeCell?.row, blanks(store.getState())]).toEqual([42, 100]);
    for (let i = 0; i < 40; i++) move(100);
    expect([store.getState().activeCell?.row, blanks(store.getState())]).toEqual([1001, 1000]);
  });

  it("a number never grows", () => {
    const { store, move } = mount({ spareRow: 3 });
    move(50);
    expect([store.getState().activeCell?.row, blanks(store.getState())]).toEqual([4, 3]);
  });

  it("the jump keys stay on real cells and never grow", () => {
    const { store, press, select } = mount();
    select(1);
    press("jumpDown");
    expect(store.getState().activeCell?.row).toBe(1);
    select(30);
    press("moveLastCell");
    expect([store.getState().activeCell, blanks(store.getState())]).toEqual([{ row: 1, col: 1 }, 50]);
  });

  it("Ctrl+Up from a blank goes to the last filled cell, Ctrl+Left and Ctrl+Right to the row edges", () => {
    const { store, press, select } = mount();
    select(20, 1);
    press("jumpLeft");
    expect(store.getState().activeCell).toEqual({ row: 20, col: 0 });
    press("jumpRight");
    expect(store.getState().activeCell).toEqual({ row: 20, col: 1 });
    press("jumpUp");
    expect(store.getState().activeCell).toEqual({ row: 1, col: 1 });
  });

  it("with client pages the blanks fill the last page, and a full last page keeps one", () => {
    expect(blanks(mount({ pageSize: 10 }).store.getState())).toBe(8);
    expect(blanks(mount({ pageSize: 2 }).store.getState())).toBe(1);
  });

  it("the cursor and an open edit keep their distance to the last row when rows arrive", () => {
    const data = rows.slice();
    const { store, select, setProps } = mount({ defaultData: undefined, data });
    select(6);
    act(() => store.getState().actions.startEditingAt({ row: 6, col: 0 }, "x"));
    setProps({ data: [...data, { id: "r2", name: "late", n: 9 }] });
    expect([store.getState().activeCell, store.getState().editing?.coord]).toEqual([{ row: 7, col: 0 }, { row: 7, col: 0 }]);
  });
});

describe("a write into a blank row", () => {
  it("creates the rows up to it and writes the value as one change", () => {
    const { store, createRow, changes, names, type } = mount({ spareRow: 3 });
    type(4, "x", { dx: 0, dy: 1 });
    expect(createRow.mock.calls.map(([index]) => index)).toEqual([2, 3, 4]);
    expect(names()).toEqual(["c", "a", "", "", "x"]);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.ops.map((op) => (op.type === "insert" ? [op.index, op.row.name] : null))).toEqual([[2, ""], [3, ""], [4, "x"]]);
    expect([store.getState().activeCell, store.getState().spareDraft]).toEqual([{ row: 5, col: 0 }, null]);
  });

  it("Escape, an empty value, and Enter or F2 create nothing", () => {
    const { store, changes, press, select, type } = mount();
    select(5);
    press("edit");
    expect(store.getState().editing?.coord).toEqual({ row: 5, col: 0 });
    act(() => store.getState().actions.cancelEditing());
    type(5, "");
    expect([changes, store.getState().data.length]).toEqual([[], 2]);
  });

  it("waits for an async createRow of every row", async () => {
    let id = 0;
    const { names, changes, store } = mount({ createRow: () => Promise.resolve({ id: `late${id++}`, name: "", n: 0 }) });
    await act(async () => store.getState().actions.selectCellAt({ row: 3, col: 0 }));
    await act(async () => store.getState().actions.startEditingAt({ row: 3, col: 0 }, "x"));
    act(() => store.getState().actions.commitEditing("x"));
    expect([names(), changes.length]).toEqual([["c", "a", "", "x"], 1]);
  });

  it("does not run validateRow on the empty rows above it", () => {
    const validateRow = vi.fn((row: Row) => (row.name === "" ? { name: "Name is empty" } : null));
    const { store, type } = mount({ validateRow });
    type(4, "x");
    expect(store.getState().cellErrors.size).toBe(0);
  });

  it("a click away to a deeper blank keeps that cell", () => {
    const { store } = mount();
    act(() => store.getState().actions.startEditingAt({ row: 2, col: 0 }, "x"));
    act(() => store.getState().actions.selectCellAt({ row: 9, col: 1 }));
    act(() => store.getState().actions.commitEditing("x"));
    expect([store.getState().data.length, store.getState().activeCell]).toEqual([3, { row: 9, col: 1 }]);
  });
});

describe("a paste that meets blank rows", () => {
  it("into a blank row creates the gap and every pasted row as one change", () => {
    const { store, changes, names, select } = mount();
    select(4);
    act(() => void pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store));
    expect([names(), changes.length]).toEqual([["c", "a", "", "", "x", "y"], 1]);
  });

  it("from the last real cell runs on into the blanks, also under a sort", () => {
    const { store, names, select } = mount({ defaultSortState: [{ columnId: "name", direction: "asc" }] });
    expect(names()).toEqual(["a", "c"]);
    select(1);
    act(() => void pasteText(store.getState(), store.getState().actions, "x\ny\nz", undefined, store));
    expect(names()).toEqual(["a", "x", "y", "z"]);
  });
});
