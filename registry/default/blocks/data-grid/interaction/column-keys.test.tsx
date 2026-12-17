import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from "../store";
import { dispatchGridAction } from "./use-grid-interaction";
import type { GridAction } from "../types";

type Row = { id: string; a: string; b: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a", width: 100 },
  { id: "b", header: "B", accessorKey: "b", width: 100 },
];

function mount(props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[{ id: "1", a: "x", b: "y" }]} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  const store = api!;
  act(() => store.getState().actions.selectCellAt({ col: 0, row: 0 }));
  return store;
}

const press = (store: StoreApi<DataGridStoreState>, action: GridAction, extra: { scroll?: HTMLElement | null; headerColumnId?: string; preventDefault?: () => void } = {}) =>
  act(() =>
    dispatchGridAction({
      action,
      actions: store.getState().actions,
      storeApi: store,
      scrollRef: { current: extra.scroll ?? null },
      scrollCellIntoView: () => {},
      preventDefault: extra.preventDefault ?? (() => {}),
      headerColumnId: extra.headerColumnId,
    }),
  );

describe("openCellMenu from the keyboard", () => {
  const withSurfaces = () => {
    const scroll = document.createElement("div");
    const cell = document.createElement("div");
    cell.setAttribute("data-active", "true");
    const header = document.createElement("div");
    header.setAttribute("role", "columnheader");
    header.setAttribute("data-column-id", "b");
    scroll.append(cell, header);
    return { scroll, cell, header };
  };

  it("opens the menu of the focused header, not of the active cell", () => {
    const store = mount();
    const { scroll, cell, header } = withSurfaces();
    const onCell = vi.fn();
    const onHeader = vi.fn();
    cell.addEventListener("contextmenu", onCell);
    header.addEventListener("contextmenu", onHeader);
    press(store, "openCellMenu", { scroll, headerColumnId: "b" });
    expect(onHeader).toHaveBeenCalledTimes(1);
    expect(onCell).not.toHaveBeenCalled();
  });

  it("leaves the key to the browser when no menu claims the contextmenu event", () => {
    const store = mount();
    const preventDefault = vi.fn();
    press(store, "openCellMenu", { scroll: withSurfaces().scroll, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("claims the key when onCellContextMenu already ran from the synthetic event, so it runs once", () => {
    const store = mount({ onCellContextMenu: () => {} });
    const preventDefault = vi.fn();
    press(store, "openCellMenu", { scroll: withSurfaces().scroll, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it("claims the key when a menu cancels the contextmenu event", () => {
    const store = mount();
    const { scroll, cell } = withSurfaces();
    cell.addEventListener("contextmenu", (event) => event.preventDefault());
    const preventDefault = vi.fn();
    press(store, "openCellMenu", { scroll, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });
});

describe("column keys obey the grid flags", () => {
  it("widenColumn and narrowColumn do nothing with enableColumnResize off", () => {
    const store = mount({ enableColumnResize: false });
    press(store, "widenColumn");
    press(store, "narrowColumn");
    expect(store.getState().columnWidths["a"]).toBeUndefined();
  });

  it("leaves the key to the browser when resize or reorder is off", () => {
    const preventDefault = vi.fn();
    const resizeOff = mount({ enableColumnResize: false });
    press(resizeOff, "widenColumn", { preventDefault });
    const reorderOff = mount({ enableColumnReorder: false });
    press(reorderOff, "moveColumnTowardEnd", { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("moveColumnTowardEnd does nothing with enableColumnReorder off", () => {
    const store = mount({ enableColumnReorder: false });
    press(store, "moveColumnTowardEnd");
    expect(store.getState().visibleColumns.map((column) => column.id)).toEqual(["a", "b"]);
  });
});

describe("column move keys with column groups", () => {
  const grouped = (ids: readonly string[]): ColumnDef<Row, unknown>[] => ids.map((id) => ({ id, header: id.toUpperCase(), accessorKey: "a" }));
  const flat = { columns: grouped(["first", "last", "title", "dept"]), columnGroups: [{ id: "name", header: "Name", children: ["first", "last"] }, { id: "work", header: "Work", children: ["title", "dept"] }] };
  const nested = { columns: grouped(["a1", "a2", "b1", "c1"]), columnGroups: [{ id: "outer", header: "Outer", children: [{ id: "inner", header: "Inner", children: ["a1", "a2"] }, "b1"] }, { id: "c", header: "C", children: ["c1"] }] };
  it.each([
    { name: "a column inside its group moves alone", props: flat, col: 0, action: "moveColumnTowardEnd", order: ["last", "first", "title", "dept"] },
    { name: "a column at the start edge of its group moves the group", props: flat, col: 2, action: "moveColumnTowardStart", order: ["title", "dept", "first", "last"] },
    { name: "a column at the end edge of its group moves the group", props: flat, col: 1, action: "moveColumnTowardEnd", order: ["title", "dept", "first", "last"] },
    { name: "a column at the edge of a nested group moves that group past its sibling", props: nested, col: 1, action: "moveColumnTowardEnd", order: ["b1", "a1", "a2", "c1"] },
    { name: "a column at the edge of a group and its parent moves the parent", props: nested, col: 2, action: "moveColumnTowardEnd", order: ["c1", "a1", "a2", "b1"] },
  ] as const)("$name", ({ props, col, action, order }) => {
    const store = mount(props);
    act(() => store.getState().actions.selectCellAt({ col, row: 0 }));
    press(store, action);
    expect(store.getState().visibleColumns.map((column) => column.id)).toEqual(order);
  });
});

describe("column keys announce through the live region", () => {
  it("a move names the column and its new position, and a resize names the new width", () => {
    const store = mount();
    press(store, "moveColumnTowardEnd");
    expect(store.getState().liveAnnouncement).toMatchObject({ kind: "columnMoved", count: 2, label: "A" });
    press(store, "widenColumn");
    expect(store.getState().liveAnnouncement).toMatchObject({ kind: "columnResized", count: 116, label: "A" });
  });
});

describe("a column move that the app refuses", () => {
  it("is not announced when another column hides later", async () => {
    const store = mount({ columnActions: { move: () => {} } });
    act(() => store.getState().actions.selectCellAt({ col: 1, row: 0 }));
    press(store, "moveColumnTowardStart");
    await act(async () => store.getState().actions.setColumnHidden("a", true));
    expect(store.getState().liveAnnouncement?.kind).not.toBe("columnMoved");
  });
});

describe("addSort", () => {
  it("adds the active column as a further sort level", () => {
    const store = mount();
    act(() => store.getState().actions.toggleSort("b"));
    press(store, "addSort");
    expect(store.getState().sortState.map((sort) => sort.columnId)).toEqual(["b", "a"]);
  });
});

describe("selectColumn under the default header click", () => {
  it("selects the active column while a header click sorts", () => {
    const store = mount();
    expect(store.getState().headerClickBehavior).toBe("sort");
    press(store, "selectColumn");
    expect(store.getState().selection.columns.hasIndex(0)).toBe(true);
  });
});
