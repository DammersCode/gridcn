import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef, FilterNode } from "../types";
import { createDataGridStore } from "./create-store";
import { COLLAPSED, EXPANDED } from "./group-state";
import { allRowsSelectedState } from "./hooks";
import { readSelectedRows } from "./selected-rows";
import { deriveRowIds } from "./selection-state";
import { getInternalActions } from "./internal-actions";
import { rowOperationTargets } from "./row-operation-targets";
import { getSelectedRowIds } from "./compute";
import { checkedRowsView } from "./checked-rows";
import { copyScopeCellIds, resolveCopyScope, serializeCopyScope } from "../clipboard/copy-scope";
import { dispatchGridAction } from "../interaction/dispatch-grid-action";
import type { InternalSyncProps } from "./types";
import { rowIdAtViewRow } from "./view-rows";
import { treeParentsHeldOpen } from "./feature-slots";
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

const hide = (name: string): FilterNode[] => [{ columnId: "name", operator: "notEquals", value: name }];

function make(props: Partial<InternalSyncProps> = {}) {
  const init = { enableRowDelete: true, defaultData: seed(), columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId: (row: Row) => row.parent, checkSubtree: true, defaultExpanded: COLLAPSED, ...props } as unknown as InternalSyncProps;
  const store = createDataGridStore(init);
  const state = () => store.getState();
  const view = () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row));
  const channel = () => state().selection.rows.toArray().map((row) => rowIdAtViewRow(state(), row));
  const selected = () => {
    const value = readSelectedRows(state());
    return value.mode === "ids" ? value.ids : value;
  };
  return { store, init, state, actions: state().actions, view, channel, selected };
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

  it("a Shift range steps from the rule its gesture started on, so shrinking it unchecks the rows it left", () => {
    const grid = make();
    grid.actions.setRowCheckedAt(0, true);
    getInternalActions(grid.store)._checkRowRangeAt(2);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    getInternalActions(grid.store)._checkRowRangeAt(1);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2", "b", "b1"]);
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
    grid.actions.setFilterState(hide("Avocado"));
    expect(grid.channel()).toEqual(["a", "a1", "a1x"]);
    expect(grid.state().treeChecks?.mixed.length).toBe(0);
  });

  it("checking a parent under a client filter leaves its filter-hidden children unchecked after the filter clears", () => {
    const grid = make({ defaultExpanded: EXPANDED });
    grid.actions.setFilterState(hide("Avocado"));
    grid.actions.setRowChecked("a", true);
    grid.actions.setFilterState([]);
    expect(grid.selected()).toEqual(["a1", "a1x"]);
    expect(grid.view().filter((_, row) => grid.state().treeChecks?.mixed.hasIndex(row))).toEqual(["a"]);
  });

  it("a filter change after a check widens nothing: a child hidden at check time stays unchecked, and a child hidden later is remembered under across-filters", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setFilterState(hide("Avocado"));
    grid.actions.setRowChecked("a", true);
    grid.actions.setFilterState(hide("Axe"));
    expect(grid.state().treeChecks?.remembered).toEqual(["a1x"]);
    expect(grid.selected()).toEqual(["a1", "a1x"]);
  });

  it("a paste that renames a checked parent keeps the remembered check of its filter-hidden child under the new id", () => {
    const idColumn: ColumnDef<Row, unknown> = { id: "id", header: "Id", accessorKey: "id" };
    const grid = make({ columns: [idColumn, ...columns] as never, defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("a", true);
    grid.actions.setFilterState(hide("Axe"));
    grid.actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "id", value: "ax" }], { source: "paste", rejected: [] });
    expect(grid.state().treeChecks?.remembered).toEqual(["a1x"]);
    grid.actions.setFilterState([]);
    expect(grid.selected()).toEqual(["a1x"]);
  });

  it("with sortMode=server and across-filters, a filter that hides a child of a checked parent gives the child an unchecked decision, so the parent shows mixed after the filter clears", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters", sortMode: "server" });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Banana"));
    grid.actions.setFilterState([]);
    expect(grid.selected()).toEqual([]);
    expect(grid.view().filter((_, row) => grid.state().treeChecks?.mixed.hasIndex(row))).toEqual(["b"]);
  });

  it("under a client search the header box checks only the shown rows, and the shown parents stay held open", () => {
    const grid = make({ defaultExpanded: EXPANDED });
    grid.actions.setSearchText("Banana");
    expect(grid.view()).toEqual(["b", "b1"]);
    expect(treeParentsHeldOpen(grid.state())).toBe(true);
    grid.actions.setAllRowsChecked(true);
    expect(grid.selected()).toEqual(["b", "b1"]);
  });

  it("with no filter the header box sets all, so getSelectedRows lists the collapsed descendants, and a later filter only hides rows", () => {
    const grid = make({ checkedRowsLifetime: "across-filters" });
    grid.actions.setAllRowsChecked(true);
    expect(grid.state().treeChecks?.all).toBe(true);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    expect(allRowsSelectedState(grid.state())).toBe("checked");
    grid.actions.setFilterState(hide("Cherry"));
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
    grid.actions.selectRowAt(0);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2"]);
  });

  it("Ctrl click on a checked parent unchecks its subtree", () => {
    const grid = make();
    grid.actions.setAllRowsChecked(true);
    grid.actions.selectRowAt(0, { additive: true });
    expect(grid.selected()).toEqual(["b", "b1", "c"]);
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

  it("the header box on page 2 of a paged (paginated) client tree checks page 2's roots with their collapsed subtrees and no row of page 1", () => {
    const grid = make({ defaultPageSize: 1, defaultPage: 2, checkedRowsLifetime: "across-filters" });
    expect(grid.view()).toEqual(["b"]);
    grid.actions.setAllRowsChecked(true);
    expect(grid.selected()).toEqual(["b", "b1"]);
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

  it("on a paged client tree with filterMode=server and across-filters selectAllMatching returns needs-across-filters (guard)", () => {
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

const dispatch = (grid: ReturnType<typeof make>, action: "deleteRows" | "duplicateRow") =>
  dispatchGridAction({ action, actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} });

describe("checkSubtree row actions", () => {
  it("Mod+Shift+Backspace on a checked closed parent deletes its subtree and onBeforeDeleteRows lists every id", () => {
    const onBeforeDeleteRows = vi.fn(() => true);
    const grid = make({ onBeforeDeleteRows });
    grid.actions.setRowChecked("a", true);
    dispatch(grid, "deleteRows");
    expect(onBeforeDeleteRows).toHaveBeenCalledWith(expect.objectContaining({ rowIds: ["a", "a1", "a1x", "a2"], hiddenCount: 0 }), expect.anything());
    expect(grid.view()).toEqual(["b", "c"]);
  });

  it("a mixed parent survives the delete of its checked children", () => {
    const grid = make({ defaultExpanded: EXPANDED });
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("a2", false);
    dispatch(grid, "deleteRows");
    expect(grid.view()).toEqual(["a", "a2", "b", "b1", "c"]);
  });

  it("deleting a checked parent whose child a later filter hid deletes the shown subtree, keeps the remembered child, and counts it in hiddenCount", () => {
    const onBeforeDeleteRows = vi.fn(() => true);
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters", onBeforeDeleteRows });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Banana"));
    dispatch(grid, "deleteRows");
    expect(onBeforeDeleteRows).toHaveBeenCalledWith(expect.objectContaining({ rowIds: ["b"], hiddenCount: 1 }), expect.anything());
    grid.actions.setFilterState([]);
    expect(grid.selected()).toEqual(["b1"]);
  });

  it("an async onBeforeDeleteRows verdict is dropped after a decision under a closed parent changed", async () => {
    let confirm!: (ok: boolean) => void;
    const grid = make({ onBeforeDeleteRows: () => new Promise<boolean>((resolve) => (confirm = resolve)) });
    grid.actions.setRowChecked("a", true);
    dispatch(grid, "deleteRows");
    grid.actions.setRowChecked("a2", false);
    confirm(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(grid.state().data).toHaveLength(7);
  });

  it("with only a checked child under a closed mixed parent, Mod+Shift+Backspace deletes that child and not the active row", () => {
    const grid = make();
    grid.actions.setActiveCellAt({ row: 2, col: 0 });
    grid.actions.setRowChecked("b1", true);
    dispatch(grid, "deleteRows");
    expect(grid.state().data.map((row) => (row as Row).id)).toEqual(["a", "a1", "a1x", "a2", "b", "c"]);
  });

  it("deleteRows of an unchecked row keeps a remembered child that inherited its check from a checked parent, and drops the shown checks", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Banana"));
    grid.actions.deleteRows(["c"]);
    grid.actions.setFilterState([]);
    expect(grid.selected()).toEqual(["b1"]);
  });

  it("a filter-hidden unchecked child of a deleted checked parent becomes a root (guard)", () => {
    const grid = make({ defaultExpanded: EXPANDED });
    grid.actions.setFilterState(hide("Banana"));
    grid.actions.setRowChecked("b", true);
    dispatch(grid, "deleteRows");
    grid.actions.setFilterState([]);
    expect(grid.view()).toContain("b1");
    expect(grid.view()).not.toContain("b");
  });

  it("a paste over a checked tree keeps a remembered child that inherited its check from a checked parent, and drops the shown checks", async () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Banana"));
    await grid.actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "name", value: "Alpine" }], { source: "paste" } as never);
    expect(grid.state().treeChecks?.checked).toEqual([]);
    grid.actions.setFilterState([]);
    expect(grid.selected()).toEqual(["b1"]);
  });

  const duplicateRow = (row: Row, _index: number, ctx: { parentId?: string | null | undefined }) => ({ ...row, id: `${row.id}-copy`, parent: ctx.parentId === undefined ? row.parent : ctx.parentId });

  it("duplicating a checked closed parent copies its subtree under the parent's copy", () => {
    const grid = make({ duplicateRow } as never);
    grid.actions.setRowChecked("a", true);
    dispatch(grid, "duplicateRow");
    const copies = (grid.state().data as Row[]).filter((row) => row.id.endsWith("-copy"));
    expect(copies.map((row) => [row.id, row.parent])).toEqual([["a-copy", null], ["a1-copy", "a-copy"], ["a1x-copy", "a1-copy"], ["a2-copy", "a-copy"]]);
  });

  it("async duplicateRow gets the parent copy's id for each level", async () => {
    const parents: (string | null | undefined)[] = [];
    const grid = make({ duplicateRow: async (row: Row, index: number, ctx: { parentId?: string | null | undefined }) => (parents.push(ctx.parentId), duplicateRow(row, index, ctx)) } as never);
    grid.actions.setRowChecked("a1", true);
    dispatch(grid, "duplicateRow");
    await vi.waitFor(() => expect((grid.state().data as Row[]).filter((row) => row.id.endsWith("-copy"))).toHaveLength(2));
    expect(parents).toEqual(["a", "a1-copy"]);
  });

  it("duplicateRows(ids) copies a row under a closed parent", () => {
    const grid = make({ checkSubtree: false, duplicateRow } as never);
    grid.actions.duplicateRows(["a1x"]);
    expect((grid.state().data as Row[]).map((row) => row.id)).toContain("a1x-copy");
  });

  it("an async duplicateRow settles for a source under a closed parent", async () => {
    const grid = make({ checkSubtree: false, duplicateRow: async (row: Row, index: number, ctx: { parentId?: string | null | undefined }) => duplicateRow(row, index, ctx) } as never);
    grid.actions.duplicateRows(["b1"]);
    await vi.waitFor(() => expect((grid.state().data as Row[]).map((row) => row.id)).toContain("b1-copy"));
  });

  it("Shift+Alt+PageDown on a checked closed parent with rowMarkers=reorder reports moveRows skipped with view-ordered and changes no data (guard)", () => {
    const onRowActionSkipped = vi.fn();
    const grid = make({ rowMarkers: "reorder", onRowActionSkipped });
    grid.actions.setRowChecked("a", true);
    const before = grid.state().data;
    dispatchGridAction({ action: "moveRowsDown", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} });
    expect(onRowActionSkipped).toHaveBeenCalledWith(expect.objectContaining({ action: "moveRows", reason: "view-ordered" }));
    expect(grid.state().data).toBe(before);
  });
});

describe("checkSubtree copy, cut and clear", () => {
  const copied = (grid: ReturnType<typeof make>) => {
    const s = checkedRowsView(grid.state());
    return serializeCopyScope(s, resolveCopyScope(s)!).map((cells) => cells[0]);
  };

  it("copy and cut of a checked closed parent cover its subtree", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    expect(copied(grid)).toEqual(["Alpha", "Apple", "Axe", "Avocado"]);
    const s = checkedRowsView(grid.state());
    expect(copyScopeCellIds(s, resolveCopyScope(s)!).rowIds).toEqual(["a", "a1", "a1x", "a2"]);
  });

  it("clear contents of a checked closed parent clears the subtree", () => {
    const grid = make();
    grid.actions.setRowChecked("b", true);
    grid.actions.deleteSelection();
    expect((grid.state().data as Row[]).filter((row) => row.name === "").map((row) => row.id)).toEqual(["b", "b1"]);
  });

  it("copy with only a checked child under a closed mixed parent copies the child, not the active cell", () => {
    const grid = make();
    grid.actions.setRowChecked("a1x", true);
    expect(copied(grid)).toEqual(["Axe"]);
  });
});

describe("checkSubtree spec changes", () => {
  const createRow = (_index: number, ctx: { parentId: string | null }) => ({ id: "b2", parent: ctx.parentId, name: "Bun" });

  it("a filter change freezes a checked parent, and a child that arrives with the next data shows unchecked", () => {
    const grid = make({ filterMode: "server", defaultExpanded: EXPANDED, createRow } as never);
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Zzz"));
    expect(grid.state().treeChecks?.decisions.get("b")).toBe(2);
    grid.actions.insertRowsAt(grid.view().indexOf("b1"), 1, "below");
    expect(grid.view()).toContain("b2");
    expect(grid.selected()).not.toContain("b2");
  });

  it("a sort change keeps the parent cascading", () => {
    const grid = make({ filterMode: "server", defaultExpanded: EXPANDED, createRow } as never);
    grid.actions.setRowChecked("b", true);
    grid.actions.setSortState([{ columnId: "name", direction: "desc" }]);
    grid.actions.insertRowsAt(grid.view().indexOf("b1"), 1, "below");
    expect(grid.selected()).toContain("b2");
  });

  it("a controlled filterState change follows the client rule", () => {
    const grid = make({ defaultExpanded: EXPANDED, filterState: [] });
    grid.actions.setRowChecked("b", true);
    getInternalActions(grid.store)._syncProps({ ...grid.init, filterState: hide("Banana") });
    expect(grid.view()).not.toContain("b1");
    expect(grid.state().treeChecks?.decisions.get("b")).toBe(1);
    expect(grid.channel()).toEqual(["b"]);
  });
});

describe("checkSubtree data callbacks", () => {
  it("a delete of a checked closed parent fires onDataChange with every deleted row", () => {
    const onDataChange = vi.fn();
    const grid = make({ onDataChange });
    grid.actions.setRowChecked("b", true);
    grid.actions.deleteRows(grid.state().treeChecks!.checkedIds);
    const change = onDataChange.mock.calls.at(-1)![1];
    expect(change.ops.map((op: { rowId: string }) => op.rowId)).toEqual(["b", "b1"]);
  });
});

describe("checkSubtree controlled selection", () => {
  it("an echoed rowIds keeps a closed checked parent and its mixed sub-parent", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("a1x", false);
    const before = grid.state().treeChecks;
    grid.actions.setSelection({ rowIds: deriveRowIds(grid.state()), columnIds: [] } as never);
    expect(grid.state().treeChecks).toBe(before);
    expect(grid.selected()).toEqual(["a2"]);
  });

  it("a controlled rowIds that lists a row under a closed parent checks it", () => {
    const grid = make();
    grid.actions.setSelection({ rowIds: ["b1"], columnIds: [] } as never);
    expect(grid.selected()).toEqual(["b1"]);
    getInternalActions(grid.store)._syncProps({ ...grid.init, selection: { rowIds: ["a2", "c"], columnIds: [] } } as never);
    expect(grid.selected()).toEqual(["a2", "c"]);
  });
});

describe("checkSubtree announcements and caches", () => {
  it("the announcement counts the collapsed descendants", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    expect(grid.state().liveAnnouncement).toMatchObject({ kind: "rowsChecked", count: 4 });
  });

  it("SelectionState.rowIds and the menu targets change after a decision under a closed parent", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    const before = grid.state().treeChecks;
    grid.actions.setRowChecked("a2", false);
    expect(grid.state().treeChecks).not.toBe(before);
    expect(deriveRowIds(grid.state())).toEqual(["a1", "a1x"]);
    expect(rowOperationTargets(grid.state(), null).rowIds).toEqual(["a1", "a1x"]);
  });
});

describe("checkSubtree keys", () => {
  it("Ctrl+Shift+Space (toggleRow) on a mixed row checks its subtree", () => {
    const grid = make();
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("a2", false);
    grid.actions.setActiveCellAt({ row: 0, col: 0 });
    dispatchGridAction({ action: "toggleRow", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} });
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "a2"]);
  });
});

describe("checkSubtree derived channel sweep", () => {
  type Grid = ReturnType<typeof make>;
  const gestures: [string, (grid: Grid) => unknown][] = [
    ["a marker click", (g) => g.actions.setRowChecked("b", true)],
    ["setRowCheckedAt", (g) => g.actions.setRowCheckedAt(0, true)],
    ["a row number click", (g) => g.actions.selectRowAt(1)],
    ["a Ctrl row number click", (g) => g.actions.selectRowAt(1, { additive: true })],
    ["a Shift row number click", (g) => g.actions.selectRowAt(2, { extendFromLast: true })],
    ["a marker range", (g) => getInternalActions(g.store)._checkRowRangeAt(2)],
    ["the header box", (g) => g.actions.setAllRowsChecked(true)],
    ["the header box uncheck", (g) => g.actions.setAllRowsChecked(false)],
    ["selectAllMatching", (g) => g.actions.selectAllMatching()],
    ["Escape", (g) => getInternalActions(g.store)._cancelSelection()],
    ["clearSelection", (g) => g.actions.clearSelection()],
    ["setSelection(null)", (g) => g.actions.setSelection(null)],
    ["setSelection(value)", (g) => g.actions.setSelection({ rowIds: ["a1"], columnIds: [] } as never)],
    ["Ctrl+A", (g) => g.actions.selectAll()],
    ["a row delete", (g) => g.actions.deleteRows(["c"])],
    ["a filter change", (g) => g.actions.setFilterState(hide("Beta"))],
    ["a sort change", (g) => g.actions.setSortState([{ columnId: "name", direction: "desc" }])],
    ["a collapse", (g) => g.actions.toggleGroup("a")],
    ["a page change", (g) => g.actions.setPage(2)],
  ];

  it.each(gestures.flatMap(([name, gesture]) => [true, false].map((checkSubtree) => [`${name}, checkSubtree ${checkSubtree}`, gesture, checkSubtree] as const)))("the derived channel equals the view rows of C after %s", (_, gesture, checkSubtree) => {
    const grid = make({ defaultExpanded: EXPANDED, defaultPageSize: 2, checkedRowsLifetime: "across-filters", checkSubtree });
    grid.actions.setRowChecked("a", true);
    grid.actions.setRowChecked("a2", false);
    gesture(grid);
    const s = grid.state();
    const inC = new Set(s.treeChecks?.checked ?? []);
    expect(s.selection.rows.toArray()).toEqual(s.viewIndex.flatMap((dataRow, viewRow) => (inC.has(dataRow) ? [viewRow] : [])));
  });
});

describe("checkSubtree row id swaps", () => {
  it("replaceRowIds renames a check decision, also under a closed parent", () => {
    const grid = make();
    grid.actions.setRowChecked("b1", true);
    grid.actions.replaceRowIds([{ oldId: "b1", row: { id: "b1x", parent: "b", name: "Banana" } }]);
    expect(grid.selected()).toEqual(["b1x"]);
  });
});

describe("checkSubtree lifetime changes", () => {
  it("a lifetime change that remembers no hidden rows drops the remembered checks at once", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Banana"));
    expect(grid.state().treeChecks?.remembered).toEqual(["b1"]);
    getInternalActions(grid.store)._syncConfig({ ...grid.init, checkedRowsLifetime: "until-cleared" });
    expect(grid.state().treeChecks?.remembered ?? []).toEqual([]);
    expect(grid.selected()).toEqual(["b"]);
  });
});

describe("checkSubtree development warnings", () => {
  const warned = (warn: { mock: { calls: unknown[][] } }, text: string) => warn.mock.calls.filter(([message]) => String(message).includes(text)).length;

  it("checkSubtree without a tree view warns once and is ignored", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ getParentId: undefined });
    grid.actions.setRowChecked("a", true);
    expect(warned(warn, "checkSubtree needs a tree view")).toBe(1);
    expect(grid.state().treeChecks).toBeNull();
    const windowed = make({ totalRowCount: 7 });
    windowed.actions.setFilterState(hide("Beta"));
    expect(warned(warn, "checkSubtree needs a tree view: with totalRowCount")).toBe(1);
  });

  it("a copy whose parent id differs from ctx.parentId warns once per grid", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy` }) } as never);
    grid.actions.setRowChecked("a", true);
    grid.actions.duplicateRows(grid.state().treeChecks!.checkedIds);
    grid.actions.duplicateRows(["b1"]);
    expect(warned(warn, "differs from ctx.parentId")).toBe(1);
  });
});

describe("checkSubtree cap", () => {
  const capped = async () => (await import("./hidden-checked-rows")).MAX_HIDDEN_CHECKED_ROWS;
  const capWarnings = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.filter(([message]) => /check decisions/.test(String(message))).length;

  it("selectAllMatching on an unpaged client tree under a filter that would pass the cap returns too-many-checks", async () => {
    const max = await capped();
    const rows: Row[] = [{ id: "p", parent: null, name: "Keep" }];
    for (let i = 0; i <= max; i++) rows.push({ id: `h${i}`, parent: "p", name: "Hide" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ defaultData: rows, defaultFilterState: hide("Hide") });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: false, reason: "too-many-checks" });
    expect(grid.state().treeChecks).toBeNull();
    expect(capWarnings(warn)).toBe(1);
  });

  it("a row number click past the cap changes nothing and warns once", async () => {
    const max = await capped();
    const rows: Row[] = [{ id: "p", parent: null, name: "Keep" }];
    for (let i = 0; i <= max; i++) rows.push({ id: `h${i}`, parent: "p", name: "Hide" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ defaultData: rows, defaultFilterState: hide("Hide") });
    grid.actions.selectRowAt(0);
    grid.actions.selectRowAt(0);
    expect(grid.state().treeChecks).toBeNull();
    expect(capWarnings(warn)).toBe(1);
  });

  it("a freeze past the cap clears every check with the cap warning, once per grid, apart from the ignored-check warning", async () => {
    const max = await capped();
    const rows: Row[] = [];
    for (let i = 0; i <= max; i++) rows.push({ id: `r${i}`, parent: null, name: "Keep" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ defaultData: rows, filterMode: "server" });
    grid.actions.setAllRowsChecked(true);
    grid.actions.setFilterState(hide("Zzz"));
    expect(grid.state().treeChecks).toBeNull();
    grid.actions.setAllRowsChecked(true);
    grid.actions.setFilterState(hide("Yyy"));
    expect(grid.state().treeChecks).toBeNull();
    expect(warn.mock.calls.filter(([message]) => String(message).includes("every check is cleared"))).toHaveLength(1);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("so the grid ignores it"))).toHaveLength(1);
  });
});

describe("checkSubtree under until-click", () => {
  it.each([
    ["a cell click", (grid: ReturnType<typeof make>) => grid.actions.selectCellAt({ col: 0, row: 1 })],
    ["selectColumn", (grid: ReturnType<typeof make>) => grid.actions.selectColumnAt(0)],
  ])("with only a decision under a closed parent, %s resets the rule", (_, gesture) => {
    const grid = make({ checkedRowsLifetime: "until-click", enableColumnSelection: true });
    grid.actions.setRowChecked("b1", true);
    expect(grid.selected()).toEqual(["b1"]);
    gesture(grid);
    expect(grid.state().treeChecks).toBeNull();
  });
});

describe("checkSubtree writes in one store write", () => {
  it("a paste over a checked tree fires onSelectionChange once, with the shown checks dropped", async () => {
    const onSelectionChange = vi.fn();
    const grid = make({ defaultExpanded: EXPANDED, onSelectionChange });
    const unsubscribe = getInternalActions(grid.store)._subscribeSelection();
    grid.actions.setRowChecked("b", true);
    onSelectionChange.mockClear();
    await grid.actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "name", value: "Alpine" }], { source: "paste" } as never);
    expect(onSelectionChange.mock.calls.map(([value]) => value.rowIds)).toEqual([[]]);
    unsubscribe();
  });
});

describe("checkSubtree controlled syncs", () => {
  it("an echoed rowIds in a sync that adds a child keeps the rule, evaluated for the new view", () => {
    const grid = make({ defaultData: undefined, data: seed(), defaultExpanded: EXPANDED });
    grid.actions.setRowChecked("b", true);
    const echo = { rowIds: deriveRowIds(grid.state()), columnIds: [] };
    getInternalActions(grid.store)._syncProps({ ...grid.init, data: [...seed(), { id: "b2", parent: "b", name: "Bun" }], selection: echo } as never);
    expect(grid.state().treeChecks?.checkedIds).toEqual(["b", "b1", "b2"]);
    expect(grid.channel()).toEqual(["b", "b1", "b2"]);
  });

  it("a sync to sortMode=server drops the remembered tree checks at once", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("b", true);
    grid.actions.setFilterState(hide("Banana"));
    expect(grid.state().treeChecks?.remembered).toEqual(["b1"]);
    getInternalActions(grid.store)._syncProps({ ...grid.init, sortMode: "server" });
    expect(grid.state().treeChecks?.remembered ?? []).toEqual([]);
  });
});

describe("checkSubtree row number announcements", () => {
  it("a row number click on a closed parent announces its subtree", () => {
    const grid = make();
    grid.actions.selectRowAt(0);
    expect(grid.state().liveAnnouncement).toMatchObject({ kind: "rowsChecked", count: 4 });
  });
});

describe("checkSubtree details.getRowIds", () => {
  it("getRowIds lists the checked set in tree order, then the range rows outside it", () => {
    const grid = make({ checkedRowsLifetime: "until-cleared" });
    grid.actions.setRowChecked("b", true);
    grid.actions.selectCellAt({ col: 0, row: 2 });
    expect(getSelectedRowIds(grid.state())).toEqual(["b", "b1", "c"]);
  });
});

describe("duplicateRows by id on a plain grid", () => {
  it("duplicateRows(ids) copies a filter-hidden row and moves no view row", () => {
    const grid = make({ checkSubtree: false, getParentId: undefined, tree: undefined, duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy` }) } as never);
    grid.actions.setFilterState(hide("Beta"));
    grid.actions.setActiveCellAt({ row: 0, col: 0 });
    grid.actions.duplicateRows(["b"]);
    expect((grid.state().data as Row[]).map((row) => row.id)).toContain("b-copy");
    expect(grid.state().activeCell).toEqual({ row: 0, col: 0 });
  });
});

describe("checkSubtree async duplicate warnings", () => {
  it("an async copy whose parent id differs from ctx.parentId warns once per grid", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = make({ duplicateRow: async (row: Row) => ({ ...row, id: `${row.id}-copy` }) } as never);
    grid.actions.setRowChecked("a1", true);
    grid.actions.duplicateRows(grid.state().treeChecks!.checkedIds);
    await vi.waitFor(() => expect((grid.state().data as Row[]).some((row) => row.id === "a1x-copy")).toBe(true));
    expect(warn.mock.calls.filter(([message]) => String(message).includes("differs from ctx.parentId"))).toHaveLength(1);
  });
});

describe("checkSubtree second inspection", () => {
  it("an echoed controlled selection keeps its cell range", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "until-cleared" });
    grid.actions.setRowChecked("b", true);
    const value = { anchor: { rowId: "c", columnId: "name" }, range: { start: { rowId: "c", columnId: "name" }, end: { rowId: "c", columnId: "name" } }, rangeStack: [], rowIds: ["b", "b1"], columnIds: [] };
    const before = grid.state().treeChecks;
    getInternalActions(grid.store)._syncProps({ ...grid.init, selection: value });
    expect(grid.state().treeChecks).toBe(before);
    expect(grid.state().selection.current?.range).toMatchObject({ y: grid.view().indexOf("c"), height: 1 });
    expect(grid.channel()).toEqual(["b", "b1"]);
  });

  it("an echoed controlled selection that changes only its columns or removes its range applies, in a selection-only sync", () => {
    const grid = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "until-cleared", enableColumnSelection: true });
    grid.actions.setRowChecked("b", true);
    const ranged = { anchor: { rowId: "c", columnId: "name" }, range: { start: { rowId: "c", columnId: "name" }, end: { rowId: "c", columnId: "name" } }, rangeStack: [], rowIds: ["b", "b1"], columnIds: [] };
    getInternalActions(grid.store)._syncProps({ ...grid.init, selection: ranged });
    expect(grid.state().selection.current).not.toBeNull();
    getInternalActions(grid.store)._syncProps({ ...grid.init, selection: { ...ranged, anchor: null, range: null } });
    expect(grid.state().selection.current).toBeNull();
    getInternalActions(grid.store)._syncProps({ ...grid.init, selection: { ...ranged, anchor: null, range: null, columnIds: ["name"] } });
    expect(grid.state().selection.columns.length).toBe(1);
    expect(grid.channel()).toEqual(["b", "b1"]);
  });

  it("clearCellSelection keeps a decision under a closed parent under until-click", () => {
    const grid = make({ checkedRowsLifetime: "until-click" });
    grid.actions.selectCellAt({ col: 0, row: 0 });
    grid.actions.setRowChecked("b1", true);
    expect(grid.state().selection.current).not.toBeNull();
    grid.actions.clearCellSelection();
    expect(grid.selected()).toEqual(["b1"]);
  });

  it("an async duplicateRow that resolves undefined gives no parent warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // b1 resolves a copy in the same batch, so its row proves that the resolved answers were handled
    const grid = make({ duplicateRow: async (row: unknown) => (typeof row === "object" && row !== null && "id" in row && row.id === "b1" ? { id: "b1-copy", parent: "b", name: "Banana copy" } : undefined) });
    grid.actions.setRowChecked("a1", true);
    const before = grid.state().data.length;
    grid.actions.duplicateRows([...grid.state().treeChecks!.checkedIds, "b1"]);
    await vi.waitFor(() => expect(grid.state().data).toHaveLength(before + 1));
    const messages = [...warn.mock.calls, ...error.mock.calls].map(([message]) => String(message));
    expect(messages.filter((message) => message.includes("ctx.parentId") || message.includes("getParentId threw"))).toEqual([]);
  });

  it("a mode-only sync to filterMode=server drops the checks remembered on another page", () => {
    const grid = make({ defaultPageSize: 1, checkedRowsLifetime: "across-filters" });
    grid.actions.setRowChecked("a", true);
    grid.actions.setPage(2);
    expect(grid.state().treeChecks?.remembered).toEqual(["a", "a1", "a1x", "a2"]);
    getInternalActions(grid.store)._syncProps({ ...grid.init, filterMode: "server" });
    expect(grid.state().treeChecks?.remembered ?? []).toEqual([]);
  });
});

describe("duplicateRows by id on a paged plain grid", () => {
  it("duplicateRows(ids) copies a row on another page", () => {
    const grid = make({ checkSubtree: false, getParentId: undefined, tree: undefined, defaultPageSize: 2, duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy` }) } as never);
    expect(grid.view()).not.toContain("c");
    grid.actions.duplicateRows(["c"]);
    expect((grid.state().data as Row[]).map((row) => row.id)).toContain("c-copy");
  });
});

describe("checks on a tree without checkSubtree", () => {
  const flat = (props: Partial<InternalSyncProps> = {}) => make({ checkSubtree: false, checkedRowsLifetime: "until-cleared", ...props });
  const copiedIds = (grid: ReturnType<typeof make>) => {
    const s = checkedRowsView(grid.state());
    return copyScopeCellIds(s, resolveCopyScope(s)!).rowIds;
  };

  it("copy, duplicate, and the selected row ids take the checked rows under closed parents, and only those", () => {
    const grid = flat({ duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy` }) } as Partial<InternalSyncProps>);
    grid.actions.setAllRowsChecked(true);
    grid.actions.setRowChecked("a", false);
    expect(copiedIds(grid)).toEqual(["a1", "a1x", "a2", "b", "b1", "c"]);
    expect(getSelectedRowIds(grid.state())).toEqual(["a1", "a1x", "a2", "b", "b1", "c"]);
    expect(grid.state().treeChecks?.mixed.length).toBe(0);
    dispatch(grid, "duplicateRow");
    expect(grid.state().data).toHaveLength(13);
  });

  it("carries a seeded check into the rule, so a collapse and the next click keep it", () => {
    const grid = flat({ defaultExpanded: EXPANDED, defaultSelection: { rowIds: ["a1x"], columnIds: [] } } as never);
    grid.actions.setRowChecked("b", true);
    grid.actions.toggleGroup("a1");
    expect(grid.selected()).toEqual(["a1x", "b"]);
  });

  it("keeps the checks of a view that turns into a tree", () => {
    const grid = flat({ defaultExpanded: EXPANDED, getParentId: undefined });
    grid.actions.setRowChecked("a1x", true);
    getInternalActions(grid.store)._syncProps({ ...grid.init, checkSubtree: false, checkedRowsLifetime: "until-cleared", defaultExpanded: EXPANDED } as unknown as InternalSyncProps);
    grid.actions.toggleGroup("a1");
    expect(grid.selected()).toEqual(["a1x"]);
  });

  it("keeps a check through replaceRowIds under a closed parent", () => {
    const grid = flat();
    grid.actions.setRowChecked("b", true);
    grid.actions.setAllRowsChecked(false);
    grid.actions.setAllRowsChecked(true);
    grid.actions.setRowChecked("a", false);
    grid.actions.replaceRowIds([{ oldId: "b1", row: { id: "b1x", parent: "b", name: "Banana" } }]);
    expect(grid.selected()).toEqual(["a1", "a1x", "a2", "b", "b1x", "c"]);
    const one = flat();
    one.actions.toggleGroup("b");
    one.actions.setRowChecked("b1", true);
    one.actions.toggleGroup("b");
    one.actions.replaceRowIds([{ oldId: "b1", row: { id: "b1x", parent: "b", name: "Banana" } }]);
    expect(one.selected()).toEqual(["b1x"]);
  });

  it("has no decision cap: the header, a range, selectAllMatching, and a freeze under a filter reach every row past 100,000", async () => {
    const max = (await import("./hidden-checked-rows")).MAX_HIDDEN_CHECKED_ROWS;
    const rows: Row[] = [{ id: "p", parent: null, name: "Keep" }, { id: "q", parent: null, name: "Hide" }];
    for (let i = 0; i <= max; i++) rows.push({ id: `k${i}`, parent: "p", name: "Keep" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = flat({ defaultData: rows, defaultFilterState: hide("Hide"), defaultExpanded: EXPANDED });
    grid.actions.setAllRowsChecked(true);
    expect(readSelectedRows(grid.state()).count).toBe(max + 2);
    grid.actions.setAllRowsChecked(false);
    grid.actions.setRowCheckedAt(0, true);
    getInternalActions(grid.store)._checkRowRangeAt(max + 1);
    expect(readSelectedRows(grid.state()).count).toBe(max + 2);
    grid.actions.setAllRowsChecked(false);
    expect(grid.actions.selectAllMatching()).toEqual({ ok: true });
    expect(readSelectedRows(grid.state()).count).toBe(max + 2);
    grid.actions.setFilterState(hide("Zzz"));
    expect(readSelectedRows(grid.state()).count).toBe(max + 2);
    const frozen = flat({ defaultData: rows, filterMode: "server" });
    frozen.actions.setAllRowsChecked(true);
    frozen.actions.setFilterState(hide("Zzz"));
    expect(readSelectedRows(frozen.state()).count).toBe(max + 3);
    expect(warn.mock.calls.filter(([message]) => /check decisions/.test(String(message)))).toHaveLength(0);
  });

  it("starts a Shift range from checks seeded without a rule", () => {
    const seededRows = { defaultExpanded: EXPANDED, defaultSelection: { rowIds: ["c"], columnIds: [] } } as never;
    const grid = flat(seededRows);
    grid.actions.setRowCheckedAt(0, true);
    getInternalActions(grid.store)._checkRowRangeAt(2);
    expect(grid.selected()).toEqual(["a", "a1", "a1x", "c"]);
    const ranged = flat(seededRows);
    getInternalActions(ranged.store)._checkRowRangeAt(1);
    expect(ranged.selected()).toContain("c");
  });

  it("checks the first row of a duplicate row id, the row the tree files the children under", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const rows: Row[] = [{ id: "d", parent: null, name: "First" }, { id: "d", parent: null, name: "Second" }];
    const grid = flat({ defaultData: rows });
    grid.actions.setRowCheckedAt(1, true);
    expect(grid.state().selection.rows.toArray()).toEqual([0]);
  });

  it("reads unchecked once every row is unchecked after a header check", () => {
    const grid = flat();
    grid.actions.setAllRowsChecked(true);
    for (const id of ["a", "a1", "a1x", "a2", "b", "b1", "c"]) grid.actions.setRowChecked(id, false);
    expect(allRowsSelectedState(grid.state())).toBe("unchecked");
    expect(grid.state().treeChecks).toBeNull();
  });

  it("checks a row inserted after a header check, as the header covers every row of the tree", () => {
    const grid = flat({ createRow: (_index: number, ctx: { parentId: string | null }) => ({ id: "new", parent: ctx.parentId, name: "New" }) });
    grid.actions.setAllRowsChecked(true);
    grid.actions.insertRowsAt(0, 1, "below");
    expect(grid.selected()).toContain("new");
  });

  it("selectAllMatching on a paged tree checks every row by id, and a delete takes the checked rows of the page", () => {
    const grid = flat({ checkedRowsLifetime: "across-filters", defaultPageSize: 1 });
    expect(grid.actions.selectAllMatching()).toEqual({ ok: true });
    expect(grid.state().allMatching).toBe(false);
    expect(readSelectedRows(grid.state()).count).toBe(7);
    dispatch(grid, "deleteRows");
    expect(grid.state().data.map((row) => (row as Row).id)).toEqual(["b", "b1", "c"]);
  });
});
