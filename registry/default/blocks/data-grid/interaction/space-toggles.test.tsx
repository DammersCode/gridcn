import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "../store";
import { rowIdAtViewRow } from "../store/view-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; parent: string | null; name: string; done: boolean };
const rows: Row[] = [
  { id: "a", parent: null, name: "Alpha", done: false },
  { id: "a1", parent: "a", name: "Apple", done: false },
  { id: "b", parent: null, name: "Beta", done: false },
];
const name: ColumnDef<Row, unknown> = { id: "name", header: "Name", accessorKey: "name", type: "text" };
const done: ColumnDef<Row, unknown> = { id: "done", header: "Done", accessorKey: "done", type: "checkbox" };

afterEach(cleanup);
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

function mount(columns: ColumnDef<Row, unknown>[], props: Record<string, unknown>) {
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    store = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(row: Row) => row.id} {...props}>
      <Probe />
      <DataGridRoot aria-label="Fruit">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
  act(() => store.getState().actions.selectCellAt({ col: 0, row: 0 }));
  const grid = screen.getByRole(props["tree"] ? "treegrid" : "grid");
  /** True when the grid left the browser default alone. */
  const press = (init: { key: string; shiftKey?: boolean }) => {
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.keyDown(grid, init);
    });
    return notPrevented;
  };
  return { store, press, ids: () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row)) };
}

const withDetail = { detail: detailRows, renderDetail: () => <p>Detail</p>, detailHeight: 60 };
const opened = (store: StoreApi<DataGridStoreState>) => store.getState().detailExpanded;

describe("Space on a cell that cannot edit", () => {
  it("opens and closes the detail on a read-only toggle cell, and keeps the page from scrolling", () => {
    const grid = mount([{ ...name, readOnly: true }], withDetail);
    expect(grid.press({ key: " " })).toBe(false);
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: ["a"] });
    grid.press({ key: " " });
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: [] });
  });

  it("keeps Space from scrolling on a read-only toggle cell of a row without a detail", () => {
    const grid = mount([{ ...name, readOnly: true }], { ...withDetail, hasDetail: (row: Row) => row.id !== "a" });
    expect(grid.press({ key: " " })).toBe(false);
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: [] });
  });

  it("edits an editable toggle cell", () => {
    const grid = mount([name], withDetail);
    grid.press({ key: " " });
    expect(grid.store.getState().editing).not.toBeNull();
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: [] });
  });

  it("toggles a writable checkbox toggle cell", () => {
    const grid = mount([done], withDetail);
    grid.press({ key: " " });
    expect((grid.store.getState().data[0] as Row).done).toBe(true);
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: [] });
  });

  it("selects the row on Shift+Space", () => {
    const grid = mount([{ ...name, readOnly: true }], { ...withDetail, rowMarkers: "checkbox" });
    grid.press({ key: " ", shiftKey: true });
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: [] });
  });

  it("opens a read-only tree parent, and edits an editable one", () => {
    const tree = { tree: treeData, getParentId: (row: Row) => row.parent };
    const readOnly = mount([name], { ...tree, readOnly: true });
    expect(readOnly.press({ key: " " })).toBe(false);
    expect(readOnly.ids()).toEqual(["a", "a1", "b"]);
    cleanup();
    const editable = mount([name], tree);
    editable.press({ key: " " });
    expect(editable.store.getState().editing).not.toBeNull();
    expect(editable.ids()).toEqual(["a", "b"]);
  });

  it("leaves Space alone when onCellKeyDown vetoes it", () => {
    const grid = mount([{ ...name, readOnly: true, onCellKeyDown: (ctx) => (ctx.action === "toggleDetail" ? false : undefined) }], withDetail);
    expect(grid.press({ key: " " })).toBe(true);
    expect(opened(grid.store)).toEqual({ mode: "collapsed", ids: [] });
  });
});
