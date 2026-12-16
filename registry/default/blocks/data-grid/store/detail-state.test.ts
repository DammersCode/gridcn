import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "../group-types";
import { dispatchGridAction } from "../interaction/dispatch-grid-action";
import type { ColumnDef } from "../types";
import { dataHeightOf } from "../virtualization/row-geometry";
import { createDataGridStore } from "./create-store";
import { DEFAULT_DETAIL_HEIGHT_PX, takeDetailFocusRequest } from "./detail-state";
import { EXPANDED } from "./group-state";
import { getInternalActions } from "./internal-actions";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; n: number; parent?: string | null; plain?: boolean };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, n: i }));
const open = (...ids: string[]): ExpandedState => ({ mode: "collapsed", ids });

function makeStore(props: Record<string, unknown> = {}) {
  const base = { columns, getRowId: (row: Row) => row.id, defaultData: makeRows(6), detail: detailRows, renderDetail: () => null, ...props };
  const store = createDataGridStore(base as unknown as InternalSyncProps);
  const sync = (next: Record<string, unknown> = {}) => getInternalActions(store)._syncProps({ ...base, ...next } as unknown as InternalSyncProps);
  return { store, sync, state: () => store.getState(), actions: () => getInternalActions(store) };
}

describe("an invalid detailHeight", () => {
  it("names a number prop as is, without a row", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    makeStore({ detailHeight: 0, defaultDetailExpanded: EXPANDED });
    expect(warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes("detailHeight"))).toEqual([
      `[data-grid] detailHeight is 0, which is not a finite number >= 1; the detail row takes ${DEFAULT_DETAIL_HEIGHT_PX}px. Return a finite number >= 1, or "auto", for every row that has a detail row.`,
    ]);
  });
});

describe("hasDetail", () => {
  it("gets the data row index next to the row, as detailHeight does", () => {
    const hasDetail = vi.fn((_row: Row, dataRowIndex: number) => dataRowIndex !== 3);
    const grid = makeStore({ hasDetail, defaultDetailExpanded: EXPANDED, defaultSortState: [{ columnId: "n", direction: "desc" }] });
    expect(hasDetail).toHaveBeenCalledWith(grid.state().data[3], 3);
    expect(detailsOf(grid.state())).toEqual([240, 240, 0, 240, 240, 240]);
    expect(grid.actions()._hasDetail(grid.state(), 2)).toBe(false);
    expect(grid.actions()._hasDetail(grid.state(), 3)).toBe(true);
  });
});

/** The detail px under each view row. */
const detailsOf = (s: DataGridStoreState) => Array.from({ length: s.rowGeometry.count }, (_, i) => s.rowGeometry.detailOf(i));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("detail rows in the store", () => {
  it("stays uniform and builds no Float64Array while no detail row is open", () => {
    let built = 0;
    vi.stubGlobal("Float64Array", new Proxy(Float64Array, { construct: (target, args) => (built++, Reflect.construct(target, args)) }));
    const grid = makeStore({ detailHeight: 100, hasDetail: () => true, defaultDetailExpanded: open("missing") });
    grid.sync({ detailHeight: () => 100, hasDetail: () => true });
    grid.actions().toggleDetail("missing");
    grid.actions().updateCells([{ rowId: "r1", columnId: "n", value: 9 }], { source: "stream" });
    expect(grid.state().rowGeometry.uniform).toBe(36);
    expect(built).toBe(0);
    grid.actions().toggleDetail("r2");
    expect(grid.state().rowGeometry.uniform).toBeNull();
    expect(built).toBeGreaterThan(0);
  });

  it("builds no prefix while the open rows are outside the view, and keeps their ids", () => {
    let built = 0;
    vi.stubGlobal("Float64Array", new Proxy(Float64Array, { construct: (target, args) => (built++, Reflect.construct(target, args)) }));
    const grid = makeStore({ defaultDetailExpanded: open("r1") });
    built = 0;
    grid.actions().setFilterState([{ columnId: "n", operator: "gt", value: "2" }]);
    grid.actions().setSortState([{ columnId: "n", direction: "desc" }]);
    expect(grid.state().rowGeometry.uniform).toBe(36);
    expect(built).toBe(0);
    expect(grid.state().detailExpanded).toEqual(open("r1"));
  });

  it("builds no row id map for new inline detail functions while no row id is open", () => {
    const grid = makeStore({ defaultData: undefined, data: makeRows(6), hasDetail: () => true });
    const resolve = vi.spyOn(grid.state().dataWrite.rowIndexCache, "resolve");
    grid.sync({ defaultData: undefined, data: makeRows(6), hasDetail: () => true, detailHeight: () => 90 });
    grid.sync({ defaultData: undefined, data: makeRows(6), hasDetail: () => true, detailHeight: () => 90 });
    expect(resolve).not.toHaveBeenCalled();
  });

  it("keeps a detail row open across an id swap without an emit, as tree ids get none", async () => {
    const onDetailExpandedChange = vi.fn();
    const grid = makeStore({ defaultDetailExpanded: open("r1"), onDetailExpandedChange });
    grid.actions().replaceRowId("r1", { id: "s1", n: 1 });
    expect(grid.state().detailExpanded).toEqual(open("s1"));
    expect(grid.state().rowGeometry.detailOf(1)).toBe(DEFAULT_DETAIL_HEIGHT_PX);
    await Promise.resolve();
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
  });

  it("gives an open row no detail height without renderDetail, keeps its id, and takes the height once renderDetail is set", () => {
    const grid = makeStore({ detail: detailRows, renderDetail: undefined, detailHeight: 70, defaultDetailExpanded: open("r1") });
    expect(grid.state().rowGeometry.uniform).not.toBeNull();
    expect(grid.state().detailExpanded).toEqual(open("r1"));
    const config = { columns, getRowId: (row: Row) => row.id, detailHeight: 70, detail: detailRows } as unknown as InternalSyncProps;
    grid.actions()._syncConfig({ ...config, renderDetail: () => null });
    expect(detailsOf(grid.state())).toEqual([0, 70, 0, 0, 0, 0]);
    grid.actions()._syncConfig(config);
    expect(grid.state().rowGeometry.uniform).not.toBeNull();
    expect(grid.state().detailExpanded).toEqual(open("r1"));
  });

  it("opens and closes a detail row by toggleDetail and emits each change once", () => {
    const onDetailExpandedChange = vi.fn();
    const grid = makeStore({ onDetailExpandedChange });
    grid.actions().toggleDetail("r1");
    const g = grid.state().rowGeometry;
    expect(g.uniform).toBeNull();
    expect(detailsOf(grid.state())).toEqual([0, DEFAULT_DETAIL_HEIGHT_PX, 0, 0, 0, 0]);
    expect([g.heightOf(1), dataHeightOf(g, 1), g.offsetOf(2), g.ariaIndexOf(2)]).toEqual([36 + 240, 36, 36 + 276, 4]);
    expect(onDetailExpandedChange.mock.calls).toEqual([[open("r1")]]);
    grid.actions().toggleDetail("r1");
    expect(grid.state().rowGeometry.uniform).toBe(36);
    expect(onDetailExpandedChange).toHaveBeenLastCalledWith(open());
    expect(onDetailExpandedChange).toHaveBeenCalledTimes(2);
  });

  it("re-reads every open row for a new hasDetail, so no row keeps or misses its detail row", () => {
    const missed: string[] = [];
    for (let i = 0; i < 200; i++) {
      const id = `r${i}`;
      const grid = makeStore({ defaultData: makeRows(200), defaultDetailExpanded: EXPANDED, hasDetail: () => true });
      grid.sync({ defaultData: makeRows(200), defaultDetailExpanded: EXPANDED, hasDetail: (row: Row) => row.id !== id });
      if (grid.state().rowGeometry.detailOf(i) !== 0) missed.push(`${id} kept`);
      grid.sync({ defaultData: makeRows(200), defaultDetailExpanded: EXPANDED, hasDetail: () => true });
      if (grid.state().rowGeometry.detailOf(i) === 0) missed.push(`${id} missed`);
    }
    expect(missed).toEqual([]);
  });

  it("gives a row whose hasDetail throws no detail row and reports the first throw of the grid", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("has boom");
    const hasDetail = (row: Row) => {
      if (row.id === "r1") throw boom;
      return true;
    };
    const grid = makeStore({ hasDetail, defaultDetailExpanded: open("r1", "r2") });
    expect(detailsOf(grid.state())).toEqual([0, 0, DEFAULT_DETAIL_HEIGHT_PX, 0, 0, 0]);
    grid.actions().toggleDetail("r1");
    grid.actions().setDetailExpanded(EXPANDED);
    expect(grid.actions()._detailAt(1)).toBeNull();
    expect(grid.actions()._hasDetail(grid.state(), 1)).toBe(false);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("gives a detail row whose detailHeight throws the default height and reports the first throw of the grid", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("height boom");
    const detailHeight = (row: Row) => {
      if (row.id === "r1") throw boom;
      return 90;
    };
    const grid = makeStore({ detailHeight, defaultDetailExpanded: open("r1") });
    expect(detailsOf(grid.state())).toEqual([0, DEFAULT_DETAIL_HEIGHT_PX, 0, 0, 0, 0]);
    grid.actions().toggleDetail("r2");
    expect(grid.actions()._detailAt(1)?.height).toBe(DEFAULT_DETAIL_HEIGHT_PX);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("announces too many open and warns once with the fix when a toggle meets the 10,000 open ids", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = makeStore();
    grid.actions().setDetailExpanded(open(...Array.from({ length: 10_000 }, (_, i) => `gone${i}`)));
    const full = grid.state().detailExpanded;
    grid.actions().toggleDetail("r1");
    expect(grid.state().liveAnnouncement).toMatchObject({ kind: "groupTooManyOpen" });
    grid.actions().toggleDetail("r2");
    expect(grid.state().detailExpanded).toBe(full);
    const capped = warn.mock.calls.filter(([message]) => String(message).includes("detailExpanded holds 10,000 row ids, so toggleDetail changed nothing. The ids of removed rows stay in it: pass setDetailExpanded the ids of rows in data"));
    expect(capped).toHaveLength(1);
  });

  it("announces each open and close by toggleDetail with the name of the row, and a toggle that changes nothing stays silent", () => {
    const grid = makeStore();
    grid.actions().toggleDetail("r1");
    expect(grid.state().liveAnnouncement).toMatchObject({ kind: "detailOpened", label: "1" });
    grid.actions().toggleDetail("r1");
    expect(grid.state().liveAnnouncement).toMatchObject({ kind: "detailClosed", label: "1" });
    const last = grid.state().liveAnnouncement;
    grid.actions().toggleDetail("missing");
    expect(grid.state().liveAnnouncement).toBe(last);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const hidden = makeStore({ detail: detailRows, renderDetail: undefined });
    hidden.actions().toggleDetail("r1");
    expect(hidden.state().liveAnnouncement).toBeNull();
  });

  it("does nothing under a pivot: no state, no emit, no announcement", () => {
    const onDetailExpandedChange = vi.fn();
    const pivotColumns = [...columns, { id: "g", header: "G", accessorFn: (row: Row) => row.n % 2, type: "number" }];
    const grid = makeStore({ columns: pivotColumns, defaultGroupBy: ["g"], defaultPivot: { columnIds: ["n"] }, onDetailExpandedChange });
    expect(grid.state().pivot).not.toBeNull();
    grid.actions().toggleDetail("r1");
    expect(grid.state().detailExpanded).toEqual(open());
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
    expect(grid.state().liveAnnouncement).toBeNull();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ignored = makeStore({ defaultPivot: { columnIds: ["n"] } });
    ignored.actions().toggleDetail("r1");
    expect(ignored.state().detailExpanded).toEqual(open("r1"));
  });

  it("opens the detail of a row under a closed tree parent by id and stays silent, as the row is not in the view", () => {
    const rows: Row[] = [{ id: "a", n: 0, parent: null }, { id: "b", n: 1, parent: "a" }];
    const onDetailExpandedChange = vi.fn();
    const tree = makeStore({ defaultData: rows, tree: treeData, getParentId: (row: Row) => row.parent, onDetailExpandedChange });
    tree.actions().toggleDetail("b");
    expect(tree.state().detailExpanded).toEqual(open("b"));
    expect(onDetailExpandedChange).toHaveBeenCalledTimes(1);
    expect(tree.state().liveAnnouncement).toBeNull();
    tree.actions().toggleGroup("a");
    expect(detailsOf(tree.state())).toEqual([0, 240]);
  });

  it("toggles in a read-only grid", () => {
    const grid = makeStore({ readOnly: true });
    grid.actions().toggleDetail("r2");
    expect(grid.state().detailExpanded).toEqual(open("r2"));
  });

  it("reads detailHeight per row, rounds and clamps it, and takes 240 for an invalid result with one warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const heights = [50.6, 1, 1e9, Number.NaN, -1, 80];
    const grid = makeStore({ detailHeight: (_row: Row, index: number) => heights[index], defaultDetailExpanded: EXPANDED });
    expect(detailsOf(grid.state())).toEqual([51, 16, 10_000, 240, 240, 80]);
    grid.actions().refreshRowHeights();
    expect(warn.mock.calls.filter(([message]) => String(message).includes("the detail row takes 240px. Return a finite number >= 1, or \"auto\", for every row that has a detail row."))).toHaveLength(1);
  });

  it("gives no detail row to a row whose hasDetail is false, to a group row, or to a hole", () => {
    const hasDetail = (row: Row) => !row.plain;
    const rows = makeRows(3).map((row, i) => ({ ...row, plain: i === 1 }));
    const grid = makeStore({ defaultData: rows, hasDetail, detailHeight: 50, defaultDetailExpanded: EXPANDED });
    expect(detailsOf(grid.state())).toEqual([50, 0, 50]);
    const closed = makeStore({ defaultData: rows, hasDetail });
    closed.actions().toggleDetail("r1");
    closed.actions().toggleDetail("__group:n=1");
    expect(closed.state().detailExpanded).toEqual(open());

    const grouped = makeStore({ defaultGroupBy: ["n"], defaultExpanded: EXPANDED, detailHeight: 50, defaultDetailExpanded: EXPANDED });
    expect(detailsOf(grouped.state())).toEqual([0, 50, 0, 50, 0, 50, 0, 50, 0, 50, 0, 50]);

    const holes = [undefined, { id: "r1", n: 1 }, undefined] as unknown as Row[];
    const lazy = makeStore({ defaultData: undefined, data: holes, totalRowCount: 3, detailHeight: 50, defaultDetailExpanded: EXPANDED });
    expect(detailsOf(lazy.state())).toEqual([0, 50, 0]);
  });

  it("gives a tree row its own detail row", () => {
    const rows: Row[] = [{ id: "a", n: 0, parent: null }, { id: "b", n: 1, parent: "a" }];
    const tree = makeStore({ defaultData: rows, tree: treeData, getParentId: (row: Row) => row.parent, defaultExpanded: EXPANDED, detailHeight: 50, defaultDetailExpanded: open("b") });
    expect(detailsOf(tree.state())).toEqual([0, 50]);
  });

  it("opens every row except the listed ones in mode expanded", () => {
    const grid = makeStore({ detailHeight: 50, defaultDetailExpanded: { mode: "expanded", ids: ["r0", "r5"] } });
    expect(detailsOf(grid.state())).toEqual([0, 50, 50, 50, 50, 0]);
    grid.actions().toggleDetail("r0");
    expect(grid.state().detailExpanded).toEqual({ mode: "expanded", ids: ["r5"] });
  });

  it("keeps the open rows by row id through a sort and a filter", () => {
    const grid = makeStore({ detailHeight: 50, defaultDetailExpanded: open("r1") });
    grid.actions().setSortState([{ columnId: "n", direction: "desc" }]);
    expect(detailsOf(grid.state())).toEqual([0, 0, 0, 0, 50, 0]);
    grid.actions().setFilterState([{ columnId: "n", operator: "gt", value: "2" }]);
    expect(grid.state().rowGeometry.uniform).toBe(36);
    grid.actions().setFilterState([]);
    expect(detailsOf(grid.state())).toEqual([0, 0, 0, 0, 50, 0]);
  });

  it("allocates no geometry array for a write that keeps a view hiding every open row", () => {
    const grid = makeStore({ detailHeight: 50, defaultDetailExpanded: open("r1") });
    grid.actions().setFilterState([{ columnId: "n", operator: "gt", value: "2" }]);
    const before = grid.state().rowGeometry;
    let built = 0;
    const counted = <T extends object>(Real: T) => new Proxy(Real, { construct: (target, args) => (built++, Reflect.construct(target as never, args)) });
    vi.stubGlobal("Float64Array", counted(Float64Array));
    vi.stubGlobal("Uint16Array", counted(Uint16Array));
    try {
      grid.actions().updateCells([{ rowId: "r4", columnId: "n", value: 9 }], { source: "stream" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(grid.state().rowGeometry).toBe(before);
    expect(built).toBe(0);
  });

  it("keeps the ids of rows that leave data or lose their detail, without an emit, and opens them when the rows return", async () => {
    const onDetailExpandedChange = vi.fn();
    const rows = makeRows(4);
    const grid = makeStore({ defaultData: undefined, data: rows, detailHeight: 50, defaultDetailExpanded: open("r1", "r2", "later"), onDetailExpandedChange });
    grid.sync({ defaultData: undefined, data: [rows[0], rows[2], rows[3]] });
    expect(detailsOf(grid.state())).toEqual([0, 50, 0]);
    grid.sync({ defaultData: undefined, data: rows, hasDetail: (row: Row) => row.id !== "r2" });
    expect(detailsOf(grid.state())).toEqual([0, 50, 0, 0]);
    grid.sync({ defaultData: undefined, data: rows, hasDetail: () => true });
    expect(detailsOf(grid.state())).toEqual([0, 50, 50, 0]);
    expect(grid.state().detailExpanded).toEqual(open("r1", "r2", "later"));
    await Promise.resolve();
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
  });

  it("re-reads only the open rows a write replaces", () => {
    const detailHeight = vi.fn((row: Row) => 50 + row.n);
    const grid = makeStore({ detailHeight, defaultDetailExpanded: open("r1", "r4") });
    detailHeight.mockClear();
    grid.actions().updateCells([{ rowId: "r3", columnId: "n", value: 9 }], { source: "stream" });
    expect(detailHeight).not.toHaveBeenCalled();
    grid.actions().updateCells([{ rowId: "r4", columnId: "n", value: 9 }], { source: "stream" });
    expect(detailHeight.mock.calls.map(([row]) => row.id)).toEqual(["r4"]);
    expect(grid.state().rowGeometry.detailOf(4)).toBe(59);
  });

  it("re-lays every open row for a new number, also when the samples would land on holes", () => {
    const data = Array.from({ length: 1000 }, (_, i) => (i === 500 ? { id: "r500", n: 500 } : undefined)) as unknown as Row[];
    const grid = makeStore({ defaultData: undefined, data, totalRowCount: 1000, detailHeight: 240, defaultDetailExpanded: EXPANDED });
    expect(grid.state().rowGeometry.detailOf(500)).toBe(240);
    grid.sync({ defaultData: undefined, data, totalRowCount: 1000, detailHeight: 400 });
    expect(grid.state().rowGeometry.detailOf(500)).toBe(400);
  });

  it("samples a new function past holes and past ids that resolve to no row", () => {
    const data = Array.from({ length: 1000 }, (_, i) => (i === 3 || i === 500 ? { id: `r${i}`, n: i } : undefined)) as unknown as Row[];
    const tall = (id: string) => (row: Row) => (row.id === id ? 80 : 40);
    const grid = makeStore({ defaultData: undefined, data, totalRowCount: 1000, detailHeight: tall(""), defaultDetailExpanded: EXPANDED });
    grid.sync({ defaultData: undefined, data, totalRowCount: 1000, detailHeight: tall("r500") });
    expect(grid.state().rowGeometry.detailOf(500)).toBe(80);
    // 100 unknown ids with r1 at position 50, which no evenly spaced sample of 101 ids hits.
    const ids = Array.from({ length: 101 }, (_, k) => (k === 50 ? "r1" : `gone${k}`));
    const collapsed = makeStore({ detailHeight: tall(""), defaultDetailExpanded: open(...ids) });
    collapsed.sync({ detailHeight: tall("r1") });
    expect(collapsed.state().rowGeometry.detailOf(1)).toBe(80);
  });

  it("keeps the geometry for a new inline detailHeight with the same results, until refreshRowHeights", () => {
    const rows = makeRows(100);
    const inline = (tall: readonly string[]) => (row: Row) => (tall.includes(row.id) ? 80 : 40);
    const grid = makeStore({ defaultData: rows, detailHeight: inline([]), defaultDetailExpanded: EXPANDED });
    const before = grid.state();
    // Row 1 is not among the 32 evenly spaced samples of 100 rows.
    grid.sync({ detailHeight: inline(["r1"]) });
    expect(grid.state()).toBe(before);
    expect(grid.state().rowGeometry.detailOf(1)).toBe(40);
    grid.actions().refreshRowHeights();
    expect(grid.state().rowGeometry.detailOf(1)).toBe(80);
  });

  it.each([
    ["expanded", EXPANDED],
    ["collapsed", open(...makeRows(100).map((r) => r.id))],
  ])("re-reads the open rows in mode %s when a new detailHeight changes only the detail of the active row", (_, defaultDetailExpanded) => {
    const inline = (tall: readonly string[]) => (row: Row) => (tall.includes(row.id) ? 80 : 40);
    const grid = makeStore({ defaultData: makeRows(100), detailHeight: inline([]), defaultDetailExpanded });
    grid.actions().setActiveCellAt({ row: 1, col: 0 });
    grid.sync({ detailHeight: inline(["r1"]) });
    expect(grid.state().rowGeometry.detailOf(1)).toBe(80);
  });

  it("adds the detail rows to the heights of getRowHeight", () => {
    const grid = makeStore({ getRowHeight: (row: Row) => 20 + row.n * 10, detailHeight: 100, defaultDetailExpanded: open("r0") });
    const g = grid.state().rowGeometry;
    expect([g.heightOf(0), dataHeightOf(g, 0), g.heightOf(1)]).toEqual([120, 20, 30]);
  });

  it("reads the detail row a view row can open for the toggle UI", () => {
    const grid = makeStore({ detailHeight: 70, hasDetail: (row: Row) => row.n !== 2, defaultDetailExpanded: open("r1") });
    expect(grid.actions()._detailAt(1)).toEqual({ rowId: "r1", open: true, height: 70 });
    expect(grid.actions()._detailAt(0)).toEqual({ rowId: "r0", open: false, height: 70 });
    expect(grid.actions()._detailAt(2)).toBeNull();
    expect(grid.actions()._detailAt(99)).toBeNull();
  });

  it("notifies once for a new hasDetail while no detail row is open, so the toggles follow it", () => {
    const hasDetail = (row: Row) => row.n !== 2;
    const grid = makeStore({ hasDetail });
    const listener = vi.fn();
    grid.store.subscribe(listener);
    grid.sync({ hasDetail });
    expect(listener).not.toHaveBeenCalled();
    grid.sync({ hasDetail: () => true });
    expect(listener).toHaveBeenCalledOnce();
    expect(grid.actions()._hasDetail(grid.state(), 2)).toBe(true);
  });

  it("leaves the key alone when the active row has no detail row", () => {
    const grid = makeStore({ hasDetail: (row: Row) => row.n !== 3 });
    const preventDefault = vi.fn();
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    dispatchGridAction({ action: "toggleDetail", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(grid.state().detailExpanded).toEqual(open());
  });

  it("dispatches the toggleDetail action on the active row", () => {
    const grid = makeStore();
    const preventDefault = vi.fn();
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    dispatchGridAction({ action: "toggleDetail", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault });
    expect(grid.state().detailExpanded).toEqual(open("r3"));
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it("leaves the key alone and writes no state without renderDetail", () => {
    const grid = makeStore({ detail: detailRows, renderDetail: undefined });
    const preventDefault = vi.fn();
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    dispatchGridAction({ action: "toggleDetail", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(grid.state().detailExpanded).toEqual(open());
  });

  it("asks the detail row for focus when the action opens it, and not when it closes it", () => {
    const grid = makeStore();
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    const dispatch = () => dispatchGridAction({ action: "toggleDetail", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} });
    dispatch();
    expect(takeDetailFocusRequest(grid.store, "r2")).toBe(false);
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(true);
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(false);
    dispatch();
    expect(grid.state().detailExpanded).toEqual(open());
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(false);
  });

  it("drops a focus request whose detail row did not mount before the row closed, the cursor moved, or another detail opened", () => {
    const grid = makeStore();
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    const dispatch = () => dispatchGridAction({ action: "toggleDetail", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} });
    dispatch();
    grid.state().actions.toggleDetail("r3");
    grid.state().actions.toggleDetail("r3");
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(false);
    grid.state().actions.toggleDetail("r3");
    dispatch();
    grid.store.setState({ activeCell: { row: 1, col: 0 } });
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(false);
    grid.state().actions.toggleDetail("r3");
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    dispatch();
    grid.state().actions.toggleDetail("r1");
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(false);
  });
});

describe("controlled detailExpanded", () => {
  it("keeps a keyboard focus request through the echo and an equal prop", () => {
    const emitted: ExpandedState[] = [];
    const grid = makeStore({ detailExpanded: open(), onDetailExpandedChange: (next: ExpandedState) => emitted.push(next) });
    grid.store.setState({ activeCell: { row: 3, col: 0 } });
    dispatchGridAction({ action: "toggleDetail", actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} });
    expect(emitted).toEqual([open("r3")]);
    grid.sync({ detailExpanded: emitted[0] });
    grid.sync({ detailExpanded: open("r3") });
    expect(takeDetailFocusRequest(grid.store, "r3")).toBe(true);
  });

  it("applies a new prop, keeps a gesture against an unchanged prop, and ignores the echo of an emitted value", () => {
    const emitted: ExpandedState[] = [];
    const prop = open("r1");
    const grid = makeStore({ detailExpanded: prop, onDetailExpandedChange: (next: ExpandedState) => emitted.push(next) });
    expect(grid.state().detailExpanded).toEqual(open("r1"));
    grid.actions().toggleDetail("r2");
    expect(grid.state().detailExpanded).toEqual(open("r1", "r2"));
    grid.sync({ detailExpanded: prop });
    expect(grid.state().detailExpanded).toEqual(open("r1", "r2"));
    const before = grid.state();
    grid.sync({ detailExpanded: emitted[0] });
    expect(grid.state()).toBe(before);
    grid.sync({ detailExpanded: open("r4") });
    expect(grid.state().detailExpanded).toEqual(open("r4"));
    const applied = grid.state().detailExpanded;
    grid.sync({ detailExpanded: open("r4") });
    expect(grid.state().detailExpanded).toBe(applied);
  });

  it("drops the controlled flag when the prop goes away", () => {
    const grid = makeStore({ detailExpanded: open("r1") });
    expect(grid.state().detailExpandedControlled).toBe(true);
    grid.sync({ detailExpanded: undefined });
    expect(grid.state().detailExpandedControlled).toBe(false);
    expect(grid.state().detailExpanded).toEqual(open("r1"));
  });
});
