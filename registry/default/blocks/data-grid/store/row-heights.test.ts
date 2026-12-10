import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { bestMs, budget, pairedMedian } from "../test/perf-budget.test-helper";
import { variableGeometry } from "../virtualization/row-geometry";
import { createDataGridStore } from "./create-store";
import { EXPANDED } from "./group-state";
import { getInternalActions } from "./internal-actions";
import { createRowHeights, MIN_VARIABLE_ROW_HEIGHT_PX } from "./row-heights";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; n: number; tall?: boolean; parent?: string | null };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, n: i }));
const heightOf = (row: Row) => (row.tall ? 80 : 40);

function makeStore(props: Record<string, unknown> = {}) {
  const base = { columns, getRowId: (row: Row) => row.id, defaultData: makeRows(6), ...props };
  const store = createDataGridStore(base as unknown as InternalSyncProps);
  const sync = (next: Record<string, unknown> = {}) => getInternalActions(store)._syncProps({ ...base, ...next } as unknown as InternalSyncProps);
  return { store, sync, state: () => store.getState(), actions: () => getInternalActions(store) };
}

const offsets = (s: DataGridStoreState) => Array.from({ length: s.rowGeometry.count + 1 }, (_, i) => s.rowGeometry.offsetOf(i));

afterEach(() => vi.restoreAllMocks());

describe("row geometry without getRowHeight", () => {
  it("is uniform at the default row height and builds no Float64Array on mount, sync, or writes", () => {
    const Real = Float64Array;
    let built = 0;
    vi.stubGlobal("Float64Array", new Proxy(Real, { construct: (target, args) => (built++, Reflect.construct(target, args)) }));
    try {
      const grid = makeStore();
      grid.sync();
      grid.actions().updateCells([{ rowId: "r1", columnId: "n", value: 9 }], { source: "stream" });
      grid.actions().setPage(1);
      expect(grid.state().rowGeometry.uniform).toBe(36);
      expect(grid.state().rowGeometry.total).toBe(6 * 36);
      expect(built).toBe(0);
      makeStore({ getRowHeight: () => 50 });
      expect(built).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the geometry identity across a sync, a write, and a sort that keep the row count", () => {
    const grid = makeStore();
    const before = grid.state().rowGeometry;
    grid.sync();
    grid.actions().updateCells([{ rowId: "r1", columnId: "n", value: 9 }], { source: "stream" });
    grid.actions().setSortState([{ columnId: "n", direction: "desc" }]);
    expect(grid.state().rowGeometry).toBe(before);
  });

  it("follows the row count and the root row height", () => {
    const grid = makeStore();
    grid.actions().setFilterState([{ columnId: "n", operator: "gt", value: "3" }]);
    expect(grid.state().rowGeometry.count).toBe(2);
    grid.actions()._setRowHeight(28);
    expect(grid.state().rowGeometry.total).toBe(56);
  });
});

describe("row geometry with getRowHeight", () => {
  it("passes the grid row height to getRowHeight and detailHeight, and reads both again when it changes", () => {
    const grid = makeStore({
      getRowHeight: (_row: Row, _index: number, ctx: { rowHeight: number }) => ctx.rowHeight * 2,
      detail: detailRows,
      renderDetail: () => null,
      defaultDetailExpanded: { mode: "collapsed", ids: ["r0"] },
      detailHeight: (_row: Row, _index: number, ctx: { rowHeight: number }) => ctx.rowHeight * 3,
    });
    expect(grid.state().rowGeometry.total).toBe(6 * 72 + 108);
    grid.actions()._setRowHeight(28);
    expect(grid.state().rowGeometry.total).toBe(6 * 56 + 84);
  });

  it("lays out the rows by their heights", () => {
    const grid = makeStore({ getRowHeight: (row: Row) => 20 + (row).n * 10 });
    expect(grid.state().rowGeometry.uniform).toBeNull();
    expect(offsets(grid.state())).toEqual([0, 20, 50, 90, 140, 200, 270]);
  });

  it("rebuilds the prefix from the cached heights on a sort or a filter", () => {
    const fn = vi.fn((row: Row) => 20 + row.n * 10);
    const grid = makeStore({ getRowHeight: fn });
    const reads = fn.mock.calls.length;
    grid.actions().setSortState([{ columnId: "n", direction: "desc" }]);
    expect(offsets(grid.state())).toEqual([0, 70, 130, 180, 220, 250, 270]);
    grid.actions().setFilterState([{ columnId: "n", operator: "lt", value: "2" }]);
    expect(offsets(grid.state())).toEqual([0, 30, 50]);
    expect(fn.mock.calls.length).toBe(reads);
  });

  it("keeps the geometry on a deferred stream tick that changes no height, and updates the written row only", () => {
    const fn = vi.fn((row: Row, _index: number) => heightOf(row));
    const grid = makeStore({ getRowHeight: fn });
    const before = grid.state().rowGeometry;
    fn.mockClear();
    grid.actions().updateCells([{ rowId: "r2", columnId: "n", value: 99 }], { source: "stream", reorder: "defer" });
    expect(grid.state().rowGeometry).toBe(before);
    expect(fn.mock.calls.map(([, index]) => index)).toEqual([2]);
    grid.actions().commitChange({ source: "stream", ops: [{ type: "update", rowId: "r3", row: { id: "r3", n: 3, tall: true }, prev: grid.state().data[3], cells: [] }] });
    expect(grid.state().rowGeometry).not.toBe(before);
    expect(grid.state().rowGeometry.heightOf(3)).toBe(80);
    expect(grid.state().rowGeometry.total).toBe(5 * 40 + 80);
  });

  it("keeps the cache for a new inline function whose sampled rows keep their heights, until refreshRowHeights", () => {
    const rows = makeRows(100);
    // Each render's closure holds its own ids, so the refresh proves it reads the latest function.
    const inline = (tall: readonly string[]) => (row: Row) => (tall.includes(row.id) ? 80 : 40);
    const grid = makeStore({ defaultData: rows, getRowHeight: inline([]) });
    const before = grid.state();
    // Row 1 is not among the 32 evenly spaced samples of 100 rows.
    grid.sync({ getRowHeight: inline(["r1"]) });
    expect(grid.state()).toBe(before);
    expect(grid.state().rowGeometry.heightOf(1)).toBe(40);
    grid.actions().refreshRowHeights();
    expect(grid.state().rowGeometry.heightOf(1)).toBe(80);
  });

  it("reads every row again when a new function changes only the height of the active row", () => {
    const inline = (tall: readonly string[]) => (row: Row) => (tall.includes(row.id) ? 80 : 40);
    const grid = makeStore({ defaultData: makeRows(100), getRowHeight: inline([]) });
    grid.actions().setActiveCellAt({ row: 1, col: 0 });
    grid.sync({ getRowHeight: inline(["r1"]) });
    expect(grid.state().rowGeometry.heightOf(1)).toBe(80);
  });

  it("reads every row again when a sampled row changes height", () => {
    const rows = makeRows(100);
    const inline = (tall: readonly string[]) => (row: Row) => (tall.includes(row.id) ? 80 : 40);
    const grid = makeStore({ defaultData: rows, getRowHeight: inline([]) });
    grid.sync({ getRowHeight: inline(["r0", "r1"]) });
    expect([grid.state().rowGeometry.heightOf(0), grid.state().rowGeometry.heightOf(1)]).toEqual([80, 80]);
  });

  it("turns uniform when getRowHeight goes away and variable when it comes back", () => {
    const grid = makeStore({ getRowHeight: heightOf });
    grid.sync({ getRowHeight: undefined });
    expect(grid.state().rowGeometry.uniform).toBe(36);
    grid.sync({ getRowHeight: () => 50 });
    expect(grid.state().rowGeometry.total).toBe(300);
  });

  it("gives group rows the root row height and tree rows their own height", () => {
    const grouped = makeStore({ getRowHeight: () => 50, defaultGroupBy: ["n"], defaultExpanded: EXPANDED });
    const g = grouped.state().rowGeometry;
    expect(Array.from({ length: g.count }, (_, i) => g.heightOf(i))).toEqual([36, 50, 36, 50, 36, 50, 36, 50, 36, 50, 36, 50]);
    const treeRows: Row[] = [{ id: "a", n: 0, parent: null }, { id: "b", n: 1, parent: "a" }];
    const tree = makeStore({ defaultData: treeRows, getRowHeight: (row: Row) => (row.parent ? 60 : 30), tree: treeData, getParentId: (row: Row) => row.parent, defaultExpanded: EXPANDED });
    expect(offsets(tree.state())).toEqual([0, 30, 90]);
  });

  it("gives a hole the root row height and refills when its row loads", () => {
    const holes = [undefined, { id: "r1", n: 1 }, undefined] as unknown as Row[];
    const fn = vi.fn((_row: Row) => 50);
    const grid = makeStore({ defaultData: undefined, data: holes, totalRowCount: 3, getRowHeight: fn });
    expect(offsets(grid.state())).toEqual([0, 36, 86, 122]);
    expect(fn.mock.calls.every(([row]) => row !== undefined)).toBe(true);
    grid.sync({ defaultData: undefined, data: [{ id: "r0", n: 0 }, holes[1], undefined], totalRowCount: 3, getRowHeight: fn });
    expect(offsets(grid.state())).toEqual([0, 50, 100, 136]);
  });

  it("falls back to the root row height for an invalid result and warns once per grid", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = makeStore({ getRowHeight: (row: Row) => (row.n % 2 ? Number.NaN : 0) });
    expect(grid.state().rowGeometry.total).toBe(6 * 36);
    grid.actions().refreshRowHeights();
    expect(warn.mock.calls.filter(([message]) => String(message).includes("the row takes the grid row height. Return a finite number >= 1, or \"auto\", for every row."))).toHaveLength(1);
  });

  it("gives a row whose getRowHeight throws the root row height and reports the first throw of the grid", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("height boom");
    const throwsFor = (bad: number) => (row: Row) => {
      if (row.n === bad) throw boom;
      return 50;
    };
    const grid = makeStore({ getRowHeight: throwsFor(1) });
    expect(offsets(grid.state()).slice(0, 4)).toEqual([0, 50, 86, 136]);
    grid.sync({ getRowHeight: throwsFor(2) });
    grid.actions().updateCells([{ rowId: "r2", columnId: "n", value: 2 }], { source: "stream" });
    expect(grid.state().rowGeometry.heightOf(2)).toBe(36);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
    vi.unstubAllGlobals();
  });

  it("rounds, floors, and caps each height", () => {
    const grid = makeStore({ getRowHeight: (row: Row) => [1, 20.6, 1e9, 40, 40, 40][row.n]! });
    const g = grid.state().rowGeometry;
    expect([g.heightOf(0), g.heightOf(1), g.heightOf(2)]).toEqual([MIN_VARIABLE_ROW_HEIGHT_PX, 21, 10_000]);
  });
});

describe("detail props without renderDetail", () => {
  const detailWarnings = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.filter(([message]) => String(message).includes("without renderDetail the grid shows no detail row"));

  it.each([
    ["detailExpanded", { mode: "collapsed", ids: ["r0"] }],
    ["defaultDetailExpanded", { mode: "collapsed", ids: ["r0"] }],
    ["onDetailExpandedChange", () => {}],
    ["detailHeight", 120],
    ["hasDetail", () => true],
    ["detailToggleColumn", "name"],
  ])("warns once per grid with the fix when %s is set", (prop, value) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = makeStore({ detail: detailRows, [prop]: value });
    grid.sync({ detail: detailRows, [prop]: value });
    expect(detailWarnings(warn)).toEqual([[`[data-grid] without renderDetail the grid shows no detail row and ignores ${prop}. Pass renderDetail, or remove ${prop}.`]]);
  });

  it("names every detail prop in one warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    makeStore({ detail: detailRows, detailHeight: 120, hasDetail: () => true });
    expect(detailWarnings(warn)).toEqual([["[data-grid] without renderDetail the grid shows no detail row and ignores detailHeight, hasDetail. Pass renderDetail, or remove detailHeight, hasDetail."]]);
  });

  it("does not warn with renderDetail, or when renderDetail goes away after mount", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = makeStore({ detail: detailRows, renderDetail: () => null, detailExpanded: { mode: "collapsed", ids: ["r0"] }, detailHeight: 120 });
    grid.sync({ detail: detailRows, renderDetail: undefined, detailExpanded: { mode: "collapsed", ids: ["r0"] }, detailHeight: 120 });
    expect(detailWarnings(warn)).toEqual([]);
  });
});

describe("row geometry at 100k rows", () => {
  const ROW_COUNT = 100_000;
  const rows = makeRows(ROW_COUNT);
  const view = rows.map((_, i) => i);
  const reversed = [...view].reverse();

  it("rebuilds the prefix for a new view within the geometry budget and reads no height", ({ annotate }) => {
    const fn = vi.fn((row: unknown) => ((row as Row).n % 3) * 20 + 40);
    const heights = createRowHeights({ getRowHeight: fn }, () => {});
    const s = { viewIndex: view, data: rows, rowIdentityVersion: 0 } as unknown as DataGridStoreState;
    Object.assign(s, heights.initialState(s));
    fn.mockClear();
    // The plain geometry build of the same heights: coverage instruments it like the rebuild, so the reference tracks that slowdown.
    const cached = rows.map((row) => fn(row));
    fn.mockClear();
    const reference = bestMs(() => variableGeometry(ROW_COUNT, (viewRow) => cached[reversed[viewRow]!], 40), 10);
    let runs = 0;
    const ms = bestMs(() => {
      const patch = heights.derive(s, { viewIndex: runs++ % 2 === 0 ? reversed : view });
      expect(patch.rowGeometry?.count).toBe(ROW_COUNT);
      expect(patch.rowGeometry).not.toBe(s.rowGeometry);
    }, 10);
    annotate(`rebuild ${ms.toFixed(2)} ms, plain geometry build ${reference.toFixed(2)} ms`);
    expect(fn).not.toHaveBeenCalled();
    expect(ms).toBeLessThan(budget({ floor: 3, cap: 30, k: 4, reference }));
  });

  it("fills every height from getRowHeight on a data swap within the budget (floor 15 ms, same-run reference)", ({ annotate }) => {
    const fn = (row: unknown) => ((row as Row).n % 3) * 20 + 40;
    const swapped = rows.map((row) => ({ ...row, n: row.n + 1 }));
    const plainFillMs = bestMs(() => {
      const prefix = new Float64Array(ROW_COUNT + 1);
      for (let i = 0; i < ROW_COUNT; i++) prefix[i + 1] = prefix[i]! + fn(rows[i]);
      return prefix;
    }, 10);
    const heights = createRowHeights({ getRowHeight: fn }, () => {});
    const s = { viewIndex: view, data: rows, rowIdentityVersion: 0 } as unknown as DataGridStoreState;
    Object.assign(s, heights.initialState(s));
    let runs = 0;
    const ms = bestMs(() => {
      runs++;
      const patch = heights.derive(s, { data: runs % 2 === 0 ? rows : swapped });
      expect(patch.rowGeometry?.count).toBe(ROW_COUNT);
    }, 10);
    const limit = budget({ floor: 15, cap: 60, k: 8, reference: plainFillMs });
    annotate(`fill ${ms.toFixed(2)} ms, plain fill ${plainFillMs.toFixed(2)} ms, budget ${limit.toFixed(1)} ms`);
    expect(ms).toBeLessThan(limit);
  });

  it("rebuilds nothing for a 20-row stream tick with unchanged heights within 0.1 ms (same-run reference)", ({ annotate }) => {
    const fn = vi.fn((row: unknown) => ((row as Row).n % 3) * 20 + 40);
    const heights = createRowHeights({ getRowHeight: fn }, () => {});
    const s = { viewIndex: view, data: rows, rowIdentityVersion: 0 } as unknown as DataGridStoreState;
    Object.assign(s, heights.initialState(s));
    const ticks = [0, 1].map((t) => rows.map((row, i) => (i % 5000 === t ? { ...row } : row)));
    const plainScanMs = bestMs(() => {
      let touched = 0;
      for (let i = 0; i < ROW_COUNT; i++) if (ticks[0]![i] !== rows[i]) touched++;
      return touched;
    }, 20);
    fn.mockClear();
    let runs = 0;
    const ms = bestMs(() => {
      const patch = heights.derive(s, { data: ticks[runs++ % 2]! });
      expect(patch.rowGeometry).toBeUndefined();
    }, 20);
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(20);
    expect(fn.mock.calls.length % 20).toBe(0);
    const limit = budget({ floor: 0.1, cap: 2, k: 3, reference: plainScanMs });
    annotate(`tick ${ms.toFixed(3)} ms, plain scan ${plainScanMs.toFixed(3)} ms, budget ${limit.toFixed(2)} ms`);
    expect(ms).toBeLessThan(limit);
  });

  it("toggles a detail row without getRowHeight with no per-row Map read, within 3x a plain geometry build timed next to it", ({ annotate }) => {
    const grid = makeStore({ detail: detailRows, renderDetail: () => null, defaultData: rows, defaultDetailExpanded: { mode: "collapsed", ids: [`r${ROW_COUNT - 1}`] } });
    // The same build with free callbacks: coverage instruments it like the store, so the reference tracks that slowdown.
    const build = () => variableGeometry(ROW_COUNT, () => undefined, 36, { detailOf: () => 0 });
    const toggle = () => grid.actions().toggleDetail(`r${ROW_COUNT - 2}`);
    build();
    const mapGet = vi.spyOn(Map.prototype, "get");
    toggle();
    const mapReads = mapGet.mock.calls.length;
    mapGet.mockRestore();
    const ratio = pairedMedian(build, toggle, (buildMs, toggleMs) => toggleMs / buildMs, 11);
    annotate(`toggle / plain geometry build ${ratio.toFixed(2)}, budget 3; ${mapReads} Map reads`);
    expect(grid.state().rowGeometry.uniform).toBeNull();
    expect(mapReads).toBeLessThan(100);
    expect(ratio).toBeLessThan(3);
  });

  it("toggles a detail row in the middle by shifting the tail, under 0.7x of a plain geometry build timed next to it (about 0.5x measured)", ({ annotate }) => {
    const grid = makeStore({ detail: detailRows, renderDetail: () => null, defaultData: rows, defaultDetailExpanded: { mode: "collapsed", ids: ["r10"] } });
    const build = () => variableGeometry(ROW_COUNT, () => undefined, 36, { detailOf: () => 0 });
    const toggle = () => grid.actions().toggleDetail(`r${ROW_COUNT / 2}`);
    build();
    toggle();
    const ratio = pairedMedian(build, toggle, (buildMs, toggleMs) => toggleMs / buildMs, 11);
    annotate(`mid toggle / plain geometry build ${ratio.toFixed(2)}, budget 0.7`);
    expect(ratio).toBeLessThan(0.7);
  });

  it("does no geometry work for a write that leaves view and data alone", () => {
    const heights = createRowHeights({}, () => {});
    const s = { viewIndex: view, data: rows, rowIdentityVersion: 0 } as unknown as DataGridStoreState;
    Object.assign(s, heights.initialState(s));
    const patch = { activeCell: null };
    expect(heights.derive(s, patch)).toBe(patch);
    expect(heights.derive(s, { viewIndex: reversed })).toEqual({ viewIndex: reversed });
  });
});
