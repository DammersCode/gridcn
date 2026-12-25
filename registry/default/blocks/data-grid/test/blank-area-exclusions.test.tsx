import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, GridAction, ViewCoord } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from "../store";
import { getInternalActions } from "../store/internal-actions";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { resolveCopyScope, serializeCopyScope } from "../clipboard/copy-scope";
import { DataGridRoot } from "../root";
import { DataGridHeader } from "../header";
import { buildExportHeaders, buildExportRows, exportRowPlan } from "@/registry/default/blocks/data-grid-io/export-grid";
import { planReplace } from "@/registry/default/blocks/data-grid-find-replace/plan-replace";
import { DataGridStatusBar } from "@/registry/default/blocks/data-grid-status-bar/status-bar";
import { DataGridColumnsMenu } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";

type Row = { id: string; name: string; n: number };
const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
];
const rows: Row[] = [
  { id: "r0", name: "a", n: 1 },
  { id: "r1", name: "b", n: 2 },
];
const calls = { insert: vi.fn(), remove: vi.fn(), createRow: vi.fn(() => ({ id: "new", name: "", n: 0 })), onActiveCellChange: vi.fn() };

function mount(active: ViewCoord): StoreApi<DataGridStoreState> {
  vi.clearAllMocks();
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  render(
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(r: Row) => r.id} spareRow="grow" spareColumn="grow" enableRowDelete createRow={calls.createRow} columnActions={{ insert: calls.insert, remove: calls.remove }} onActiveCellChange={calls.onActiveCellChange}>
      <DataGridColumnsMenu />
      <DataGridRoot aria-label="Sheet">
        <DataGridHeader />
        <Probe />
      </DataGridRoot>
      <DataGridStatusBar aggregates={["count", "sum"]} />
    </DataGridProvider>,
  );
  act(() => store.getState().actions.selectCellAt(active));
  return store;
}

const press = (store: StoreApi<DataGridStoreState>, action: GridAction) =>
  act(() => dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));

it.each([{ row: 5, col: 0 }, { row: 1, col: 4 }])("Delete and the row keys act on a selection made while the cursor is on blank cell %o", (active) => {
  const store = mount(active);
  press(store, "selectAll");
  press(store, "clearContents");
  expect(store.getState().data).toMatchObject([{ name: "" }, { name: "" }]);
  act(() => store.getState().actions.selectCellAt(active));
  act(() => store.getState().actions.selectRowAt(0));
  press(store, "deleteRows");
  expect(store.getState().data).toMatchObject([{ id: "r1" }]);
});

const places = [
  ["a blank row", { row: 5, col: 0 }],
  ["a blank column", { row: 1, col: 4 }],
  ["a blank row and column", { row: 5, col: 4 }],
] as const;

describe.each(places)("with the cursor on %s", (_name, active) => {
  it("export and print hold the real rows and columns only", () => {
    const s = mount(active).getState();
    expect([buildExportHeaders(s), buildExportRows(s, "view")]).toEqual([["Name", "N"], [["a", "1"], ["b", "2"]]]);
    expect(exportRowPlan(s, "selection").rows).toHaveLength(active.row < rows.length ? 1 : 0);
  });

  it("a copy holds no value", () => {
    const s = mount(active).getState();
    const scope = resolveCopyScope(s);
    expect((scope ? serializeCopyScope(s, scope) : []).flat().join("")).toBe("");
  });

  it("find and replace, the status bar, and the header cells never see it", () => {
    const store = mount(active);
    expect(planReplace(store.getState(), "", "y").patches).toEqual([]);
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/\b(5[0-9]|1[0-9]) (rows|columns)/);
  });

  it.each(["clearContents", "deleteRows", "duplicateRow", "insertRowBelow", "insertRowAbove", "moveRowsUp", "moveRowsDown", "selectRow", "toggleRow", "selectColumn", "extendRight", "extendDown", "openCellMenu", "openColumnFilter", "edit"] as const)("the action %s changes no data and no column", (action) => {
    const store = mount(active);
    const before = store.getState();
    press(store, action);
    const after = store.getState();
    expect([after.data, after.columns, after.selection.rows.length, after.selection.columns.length, after.sortState]).toEqual([before.data, before.columns, 0, action === "selectColumn" && active.col < columns.length ? 1 : 0, []]);
    expect([calls.insert.mock.calls, calls.remove.mock.calls]).toEqual([[], []]);
  });

  it.each([
    // a real column holds its last value in row 1
    ["jumpUp", { row: active.row >= rows.length && active.col < columns.length ? 1 : 0, col: active.col }],
    ["jumpDown", { row: Math.max(active.row, rows.length - 1), col: active.col }],
    ["jumpLeft", { row: active.row, col: active.row < rows.length ? 1 : 0 }],
    ["jumpRight", { row: active.row, col: Math.max(active.col, columns.length - 1) }],
  ] as const)("%s stops at the real cells and never goes back", (action, target) => {
    const store = mount(active);
    press(store, action);
    expect(store.getState().activeCell).toEqual(target);
  });

  it.runIf(active.col >= columns.length).each(["openColumnMenu", "addSort"] as const)("%s finds no column", (action) => {
    const store = mount(active);
    const before = store.getState();
    press(store, action);
    expect([store.getState().sortState, store.getState().selection]).toEqual([[], before.selection]);
  });

  it("Ctrl+A takes every real cell", () => {
    const store = mount(active);
    press(store, "selectAll");
    expect(store.getState().selection.current?.range).toEqual({ x: 0, y: 0, width: 2, height: 2 });
  });

  it("the cursor event names no row and no column that does not exist", () => {
    mount(active);
    expect(calls.onActiveCellChange).toHaveBeenLastCalledWith(expect.objectContaining({ rowId: active.row < rows.length ? "r1" : "", columnId: active.col < columns.length ? "name" : "" }));
  });
});

it("hiding a column keeps the cursor on its blank column, counted from the last one", () => {
  const store = mount({ row: 0, col: 3 });
  act(() => store.getState().actions.setColumnHidden("n", true));
  expect(store.getState().activeCell).toEqual({ row: 0, col: 2 });
  act(() => getInternalActions(store)._moveActiveCell({ dx: -9, dy: 0 }));
  expect(store.getState().activeCell).toEqual({ row: 0, col: 0 });
});
