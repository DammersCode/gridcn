import { describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { createDataGridStore } from "./create-store";
import { COLLAPSED } from "./group-state";
import { allRowsSelectedState } from "./hooks";
import { getInternalActions } from "./internal-actions";
import { readSelectedRows } from "./selected-rows";
import { rowIdAtViewRow } from "./view-rows";
import type { InternalSyncProps } from "./types";

type Row = { id: string; parent: string | null; name: string; locked: boolean };

const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const flat = (): Row[] => ["r0", "r1", "r2", "r3", "r4", "r5"].map((id, i) => ({ id, parent: null, name: id, locked: i % 2 === 1 }));
const open = (row: Row) => !row.locked;

function make(props: Partial<InternalSyncProps> = {}) {
  const init = { defaultData: flat(), columns, getRowId: (row: Row) => row.id, isRowSelectable: open, ...props } as unknown as InternalSyncProps;
  const store = createDataGridStore(init);
  const state = () => store.getState();
  const channel = () => state().selection.rows.toArray().map((row) => rowIdAtViewRow(state(), row));
  const selected = () => {
    const value = readSelectedRows(state());
    return value.mode === "ids" ? value.ids : value;
  };
  return { store, state, actions: state().actions, channel, selected };
}

describe("isRowSelectable on a flat grid", () => {
  it("refuses to check an unselectable row by id and by view row, and checks a selectable one", () => {
    const grid = make();
    grid.actions.setRowChecked("r1", true);
    grid.actions.setRowCheckedAt(3, true);
    expect(grid.channel()).toEqual([]);
    grid.actions.setRowChecked("r2", true);
    expect(grid.channel()).toEqual(["r2"]);
  });

  it("a row number click on an unselectable row changes nothing", () => {
    const grid = make();
    grid.actions.setRowChecked("r0", true);
    grid.actions.selectRowAt(1);
    expect(grid.channel()).toEqual(["r0"]);
  });

  it("select all checks the selectable rows and reads checked", () => {
    const grid = make();
    grid.actions.setAllRowsChecked(true);
    expect(grid.channel()).toEqual(["r0", "r2", "r4"]);
    expect(allRowsSelectedState(grid.state())).toBe("checked");
    grid.actions.setAllRowsChecked(false);
    expect(grid.channel()).toEqual([]);
  });

  it("a Shift click range and a marker drag skip the unselectable rows", () => {
    const grid = make();
    grid.actions.selectRowAt(0);
    grid.actions.selectRowAt(5, { extendFromLast: true });
    expect(grid.channel()).toEqual(["r0", "r2", "r4"]);
    const second = make();
    second.actions.setRowCheckedAt(0, true);
    getInternalActions(second.store)._checkRowRangeAt(3);
    expect(second.channel()).toEqual(["r0", "r2"]);
  });

  it("keeps a check the host sets and adds no other unselectable row to it", () => {
    const grid = make();
    grid.actions.setCheckedRowIds(["r1"]);
    expect(grid.channel()).toEqual(["r1"]);
    grid.actions.setAllRowsChecked(true);
    expect(grid.channel()).toEqual(["r0", "r1", "r2", "r4"]);
  });

  it("select all and a range leave out a row that has not loaded", () => {
    const rows = flat();
    const grid = make({ defaultData: [...rows.slice(0, 2), undefined, ...rows.slice(3)] as unknown as Row[] });
    grid.actions.setAllRowsChecked(true);
    expect(grid.state().selection.rows.toArray()).toEqual([0, 3, 4, 5].filter((i) => i % 2 === 0));
    expect(grid.state().selection.rows.hasIndex(2)).toBe(false);
  });

  it("a throwing predicate rejects the row", () => {
    const grid = make({ isRowSelectable: () => { throw new Error("boom"); } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    grid.actions.setRowChecked("r0", true);
    expect(grid.channel()).toEqual([]);
  });

  it("selectAllMatching refuses where unloaded rows hide the answer", () => {
    const grid = make({ totalRowCount: 100, checkedRowsLifetime: "across-filters" });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason: "disabled" });
    expect(grid.state().allMatching).toBe(false);
  });

  it.each([
    ["the default lifetime", undefined, "needs-across-filters"],
    ["across-filters", "across-filters", "disabled"],
  ] as const)("selectAllMatching on a paged grid with %s answers its reason", (_name, checkedRowsLifetime, reason) => {
    const grid = make({ defaultPageSize: 2, rowMarkers: "checkbox", checkedRowsLifetime });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason });
    expect(grid.channel()).toEqual([]);
  });
});

describe("isRowSelectable on a tree", () => {
  // a > a1 > a1x, a > a2; a1 is locked
  const treeRows = (): Row[] => [
    { id: "a", parent: null, name: "a", locked: false },
    { id: "a1", parent: "a", name: "a1", locked: true },
    { id: "a1x", parent: "a1", name: "a1x", locked: false },
    { id: "a2", parent: "a", name: "a2", locked: false },
    { id: "b", parent: null, name: "b", locked: true },
  ];
  const tree = (props: Partial<InternalSyncProps> = {}) => make({ defaultData: treeRows(), tree: treeData, getParentId: (row: Row) => row.parent, checkSubtree: true, defaultExpanded: COLLAPSED, ...props } as unknown as Partial<InternalSyncProps>);

  it("a checked parent covers its selectable descendants and skips the locked one", () => {
    const grid = tree();
    grid.actions.setRowChecked("a", true);
    expect(grid.selected()).toEqual(["a", "a1x", "a2"]);
  });

  it("a host check on a locked leaf survives a later check of its parent", () => {
    const grid = tree({ isRowSelectable: (row: Row) => row.id !== "a2" } as Partial<InternalSyncProps>);
    grid.actions.setCheckedRowIds(["a2"]);
    expect(grid.selected()).toEqual(["a2"]);
    grid.actions.setRowChecked("a", true);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2"]);
  });

  it("a locked row cannot be checked, and select all leaves it out and still reads checked", () => {
    const grid = tree();
    grid.actions.setRowChecked("b", true);
    expect(grid.selected()).toEqual([]);
    grid.actions.setAllRowsChecked(true);
    expect(grid.selected()).toEqual(["a", "a1x", "a2"]);
    expect(allRowsSelectedState(grid.state())).toBe("checked");
  });

  it("selectAllMatching on a paged tree checks the selectable rows of every page under across-filters", () => {
    const grid = tree({ defaultPageSize: 1, checkedRowsLifetime: "across-filters" });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: true });
    expect(grid.selected()).toEqual(["a", "a1x", "a2"]);
    const loose = tree({ defaultPageSize: 1, checkedRowsLifetime: "across-filters", checkSubtree: false, isRowSelectable: (row: Row) => row.id !== "b" } as Partial<InternalSyncProps>);
    expect(loose.actions.selectAllMatching()).toEqual({ ok: true });
    expect(loose.selected()).toEqual(["a", "a1", "a1x", "a2"]);
  });

  it("selectAllMatching on a paged tree without across-filters answers needs-across-filters", () => {
    const grid = tree({ defaultPageSize: 1, rowMarkers: "checkbox" });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason: "needs-across-filters" });
    expect(grid.selected()).toEqual([]);
  });
});

describe("enableMultiRowSelection=false", () => {
  it("a check replaces the checked row", () => {
    const grid = make({ enableMultiRowSelection: false, isRowSelectable: undefined });
    grid.actions.setRowChecked("r1", true);
    grid.actions.setRowChecked("r3", true);
    expect(grid.channel()).toEqual(["r3"]);
    grid.actions.selectRowAt(4, { additive: true });
    expect(grid.channel()).toEqual(["r4"]);
    grid.actions.selectRowAt(0, { extendFromLast: true });
    expect(grid.channel()).toEqual(["r0"]);
  });

  it("select all and select all matching do nothing", () => {
    const grid = make({ enableMultiRowSelection: false, isRowSelectable: undefined });
    grid.actions.setAllRowsChecked(true);
    expect(grid.channel()).toEqual([]);
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason: "disabled" });
  });

  it("a marker drag checks only the row it ends on", () => {
    const grid = make({ enableMultiRowSelection: false, isRowSelectable: undefined });
    grid.actions.setRowCheckedAt(0, true);
    getInternalActions(grid.store)._checkRowRangeAt(3);
    expect(grid.channel()).toEqual(["r3"]);
  });

  type Writer = (grid: Pick<ReturnType<typeof make>, "store" | "state" | "actions">, viewRow: number) => void;
  const writers: [string, Writer][] = [
    ["a row number click or Shift+Space", (grid, row) => grid.actions.selectRowAt(row)],
    ["a Ctrl or Cmd click", (grid, row) => grid.actions.selectRowAt(row, { additive: true })],
    ["a Shift click", (grid, row) => grid.actions.selectRowAt(row, { extendFromLast: true })],
    ["a marker drag", (grid, row) => getInternalActions(grid.store)._checkRowRangeAt(row)],
    ["a checkbox", (grid, row) => grid.actions.setRowCheckedAt(row, true)],
    ["a check by id", (grid, row) => grid.actions.setRowChecked(rowIdAtViewRow(grid.state(), row) ?? "", true)],
  ];
  const hideR1 = [{ columnId: "name", operator: "notEquals" as const, value: "r1" }];

  it.each(writers)("%s drops a check that a filter hides", (_, write) => {
    const grid = make({ enableMultiRowSelection: false, isRowSelectable: undefined, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("r1", true);
    grid.actions.setFilterState(hideR1);
    write(grid, 2);
    expect(grid.selected()).toEqual(["r3"]);
    grid.actions.setFilterState([]);
    expect(grid.channel()).toEqual(["r3"]);
  });

  it.each(writers)("%s drops a check that left a server window", (_, write) => {
    const init = { data: flat(), columns, getRowId: (row: Row) => row.id, enableMultiRowSelection: false, totalRowCount: 6 } as unknown as InternalSyncProps;
    const store = createDataGridStore(init);
    const grid = { store, state: () => store.getState(), actions: store.getState().actions };
    grid.actions.setRowChecked("r1", true);
    getInternalActions(store)._syncProps({ ...init, data: flat().filter((row) => row.id !== "r1"), totalRowCount: 5 });
    write(grid, 2);
    const value = readSelectedRows(store.getState());
    expect(value.mode === "ids" ? value.ids : value).toEqual(["r3"]);
  });

  it("a tree row number click drops a check that a filter hides", () => {
    const grid = make({ enableMultiRowSelection: false, isRowSelectable: undefined, checkedRowsLifetime: "across-filters", tree: treeData, getParentId: (row: Row) => row.parent } as unknown as Partial<InternalSyncProps>);
    grid.actions.setRowChecked("r1", true);
    grid.actions.setFilterState(hideR1);
    grid.actions.selectRowAt(2);
    expect(grid.selected()).toEqual(["r3"]);
  });

  it("a tree check holds one row and no descendants", () => {
    const grid = make({ defaultData: [
      { id: "a", parent: null, name: "a", locked: false },
      { id: "a1", parent: "a", name: "a1", locked: false },
      { id: "b", parent: null, name: "b", locked: false },
    ], enableMultiRowSelection: false, isRowSelectable: undefined, tree: treeData, getParentId: (row: Row) => row.parent, checkSubtree: true, defaultExpanded: COLLAPSED } as unknown as Partial<InternalSyncProps>);
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("b", true);
    expect(grid.selected()).toEqual(["b"]);
  });
});
