import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef, FilterNode } from "../types";
import { createDataGridStore } from "./create-store";
import { COLLAPSED, EXPANDED } from "./group-state";
import { allRowsSelectedState } from "./hooks";
import { readSelectedRows } from "./selected-rows";
import { deriveRowIds } from "./selection-state";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";
import { rowIdAtViewRow } from "./view-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent: string | null; name: string };

const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

// a > a1 > a1x, a > a2, b > b1, c
const seed = (): Row[] => [
  { id: "a", parent: null, name: "Alpha" },
  { id: "a1", parent: "a", name: "Apple" },
  { id: "a1x", parent: "a1", name: "Axe" },
  { id: "a2", parent: "a", name: "Avocado" },
  { id: "b", parent: null, name: "Beta" },
  { id: "b1", parent: "b", name: "Banana" },
  { id: "c", parent: null, name: "Cherry" },
];

const hide = (name: string): FilterNode[] => [{ columnId: "name", operator: "notEquals", value: name } as FilterNode];

function make(props: Partial<InternalSyncProps> = {}) {
  const store = createDataGridStore({ defaultData: seed(), columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId: (row: Row) => row.parent, checkSubtree: true, defaultExpanded: COLLAPSED, ...props } as unknown as InternalSyncProps);
  const state = () => store.getState();
  const view = () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row));
  const channel = () => state().selection.rows.toArray().map((row) => rowIdAtViewRow(state(), row));
  const selected = () => {
    const value = readSelectedRows(state());
    return value.mode === "ids" ? value.ids : value;
  };
  return { store, state, actions: state().actions, view, channel, selected };
}

afterEach(() => vi.restoreAllMocks());

describe("checkSubtree on a client tree", () => {
  it("getSelectedRows lists the descendants of a checked closed parent in tree order", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2"]);
    expect(grid.channel()).toEqual(["a"]);
  });

  it("lists no mixed parent", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("a1x", false);
    expect(grid.selected()).toEqual(["a2"]);
    expect(grid.channel()).toEqual([]);
    expect(grid.state().treeChecks?.mixed.toArray()).toEqual([0]);
    expect(allRowsSelectedState(grid.state())).toBe("indeterminate");
  });

  it("rowIds of a checked closed parent hold its descendants", () => {
    const grid = make();
    grid.actions.setRowChecked("b", true);
    expect(deriveRowIds(grid.state())).toEqual(["b", "b1"]);
  });

  it("a parent shows mixed when one kept child is unchecked, and checked when only a filter-hidden child is unchecked", () => {
    const grid = make({ defaultExpanded: EXPANDED });
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("a2", false);
    expect(grid.state().treeChecks?.mixed.toArray()).toEqual([0]);
    grid.actions.setFilters(hide("Avocado"));
    expect(grid.channel()).toEqual(["a", "a1", "a1x"]);
    expect(grid.state().treeChecks?.mixed.length).toBe(0);
  });

  it("checking a parent under a client filter leaves its filter-hidden children unchecked after the filter clears", () => {
    const grid = make({ defaultExpanded: EXPANDED });
    grid.actions.setFilters(hide("Avocado"));
    grid.actions.setRowChecked("a", true);
    grid.actions.setFilters([]);
    expect(grid.selected()).toEqual(["a1", "a1x"]);
    expect(grid.view().filter((_, row) => grid.state().treeChecks?.mixed.hasIndex(row))).toEqual(["a"]);
  });

  it("a filter change after a check widens nothing: a child hidden at check time stays unchecked, and a child hidden later is remembered under across-filters", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setFilters(hide("Avocado"));
    grid.actions.setRowChecked("a", true);
    grid.actions.setFilters(hide("Axe"));
    expect(grid.state().treeChecks?.remembered).toEqual(["a1x"]);
    expect(grid.selected()).toEqual(["a1", "a1x"]);
  });

  it("with sortMode=server and across-filters, a filter that hides a child of a checked parent gives the child an unchecked decision, so the parent shows mixed after the filter clears", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters", sortMode: "server" });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilters(hide("Banana"));
    grid.actions.setFilters([]);
    expect(grid.selected()).toEqual([]);
    expect(grid.view().filter((_, row) => grid.state().treeChecks?.mixed.hasIndex(row))).toEqual(["b"]);
  });

  it("with no filter the header box sets all, so getSelectedRows lists the collapsed descendants, and a later filter only hides rows", () => {
    const grid = make({ checkedRowsLifetime: "across-filters" });
    grid.actions.setAllRowsChecked(true);
    expect(grid.state().treeChecks?.all).toBe(true);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    expect(allRowsSelectedState(grid.state())).toBe("checked");
    grid.actions.setFilters(hide("Cherry"));
    expect(grid.state().treeChecks?.remembered).toEqual(["c"]);
  });

  it("with every root checked, a parent closed over one unchecked child makes the header indeterminate", () => {
    const grid = make();
    grid.actions.setAllRowsChecked(true);
    grid.actions.setRowChecked("b1", false);
    expect(grid.channel()).toEqual(["a", "c"]);
    expect(allRowsSelectedState(grid.state())).toBe("indeterminate");
  });

  it("a plain row number click on a closed parent checks its subtree and clears the other checks", () => {
    const grid = make();
    grid.actions.setRowChecked("c", true);
    grid.actions.selectRow(0);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2"]);
  });

  it("Ctrl click on a checked parent unchecks its subtree", () => {
    const grid = make();
    grid.actions.setRowChecked("c", true);
    grid.actions.setRowChecked("a", true);
    grid.actions.selectRow(0, { additive: true });
    expect(grid.selected()).toEqual(["c"]);
  });

  it.each([
    ["setSelection(null)", (grid: ReturnType<typeof make>) => grid.actions.setSelection(null)],
    ["clearSelection", (grid: ReturnType<typeof make>) => grid.actions.clearSelection()],
    ["Escape", (grid: ReturnType<typeof make>) => getInternalActions(grid.store)._cancelSelection()],
    ["selectAll", (grid: ReturnType<typeof make>) => grid.actions.selectAll()],
  ])("with only a child checked by setRowChecked under a closed parent, %s clears it", (_, gesture) => {
    const grid = make();
    grid.actions.setRowChecked("b1", true);
    expect(grid.selected()).toEqual(["b1"]);
    gesture(grid);
    expect(grid.selected()).toEqual([]);
    expect(grid.state().treeChecks).toBeNull();
  });

  it("the header box on page 2 of a paged client tree checks page 2's roots with their collapsed subtrees and no row of page 1", () => {
    const grid = make({ defaultPageSize: 2, defaultPage: 2, checkedRowsLifetime: "across-filters" });
    expect(grid.view()).toEqual(["c"]);
    grid.actions.setAllRowsChecked(true);
    expect(grid.selected()).toEqual(["c"]);
  });

  it("the header box uncheck also clears the remembered rows of page 1 (guard)", () => {
    const grid = make({ defaultPageSize: 2, checkedRowsLifetime: "across-filters" });
    grid.actions.setAllRowsChecked(true);
    grid.actions.setPage(2);
    grid.actions.setAllRowsChecked(false);
    expect(grid.selected()).toEqual([]);
  });

  it("the header box on page 2 of a paged client tree checks page 2's roots with their collapsed subtrees and, under across-filters, keeps page 1's checks", () => {
    const grid = make({ defaultPageSize: 2, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("a", true);
    grid.actions.setPage(2);
    grid.actions.setAllRowsChecked(true);
    expect(grid.selected()).toEqual(["c", "a", "a1", "a1x", "a2"]);
  });

  it("on an unpaged client tree with a closed parent under until-cleared selectAllMatching checks every root instead of returning needs-across-filters", () => {
    const grid = make();
    expect(grid.actions.selectAllMatching()).toEqual({ ok: true });
    expect(grid.selected()).toHaveLength(7);
  });

  it("on a paged client tree with filterMode=server and across-filters selectAllMatching returns needs-across-filters", () => {
    const grid = make({ defaultPageSize: 2, filterMode: "server", checkedRowsLifetime: "across-filters" });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason: "needs-across-filters" });
  });

  it("selectAllMatching under a filter that would pass the cap returns too-many-checks and changes nothing", async () => {
    const { MAX_HIDDEN_CHECKED_ROWS } = await import("./hidden-checked-rows");
    const rows: Row[] = [];
    for (let i = 0; i <= MAX_HIDDEN_CHECKED_ROWS; i++) rows.push({ id: `r${i}`, parent: null, name: "Keep" }, { id: `h${i}`, parent: `r${i}`, name: "Hide" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ defaultData: rows, defaultPageSize: 10, checkedRowsLifetime: "across-filters", defaultFilterState: hide("Hide") });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason: "too-many-checks" });
    expect(grid.state().treeChecks).toBeNull();
  });

  it("a click that would pass MAX_HIDDEN_CHECKED_ROWS changes nothing and warns once", async () => {
    const { MAX_HIDDEN_CHECKED_ROWS } = await import("./hidden-checked-rows");
    const rows: Row[] = [{ id: "p", parent: null, name: "Keep" }];
    for (let i = 0; i <= MAX_HIDDEN_CHECKED_ROWS; i++) rows.push({ id: `h${i}`, parent: "p", name: "Hide" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ defaultData: rows, defaultFilterState: hide("Hide") });
    grid.actions.setRowChecked("p", true);
    grid.actions.setRowChecked("p", true);
    expect(grid.state().treeChecks).toBeNull();
    expect(warn.mock.calls.filter(([message]) => String(message).includes("check decisions"))).toHaveLength(1);
  });

  it("after the header box check, collapsing a parent fires no onSelectionChange", () => {
    const onSelectionChange = vi.fn();
    const grid = make({ defaultExpanded: EXPANDED, onSelectionChange });
    const unsubscribe = getInternalActions(grid.store)._subscribeSelection();
    grid.actions.setAllRowsChecked(true);
    onSelectionChange.mockClear();
    grid.actions.toggleGroup("a");
    expect(grid.channel()).toEqual(["a", "b", "b1", "c"]);
    expect(onSelectionChange).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("unchecking a row under a closed parent fires onSelectionChange", () => {
    const onSelectionChange = vi.fn();
    const grid = make({ onSelectionChange });
    const unsubscribe = getInternalActions(grid.store)._subscribeSelection();
    grid.actions.setRowChecked("a", true);
    onSelectionChange.mockClear();
    grid.actions.setRowChecked("a2", false);
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange.mock.calls[0]![0].rowIds).toEqual(["a1", "a1x"]);
    unsubscribe();
  });
});
