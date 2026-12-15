import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { bestMs, budget, fastestRatio, pairedMedian } from "../test/perf-budget.test-helper";
import { variableGeometry } from "../virtualization/row-geometry";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { createRowHeights } from "./row-heights";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; n: number; tall?: boolean; parent?: string | null };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, n: i }));

function makeStore(props: Record<string, unknown> = {}) {
  const base = { columns, getRowId: (row: Row) => row.id, defaultData: makeRows(6), ...props };
  const store = createDataGridStore(base as unknown as InternalSyncProps);
  const sync = (next: Record<string, unknown> = {}) => getInternalActions(store)._syncProps({ ...base, ...next } as unknown as InternalSyncProps);
  return { store, sync, state: () => store.getState(), actions: () => getInternalActions(store) };
}

afterEach(() => vi.restoreAllMocks());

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

  it("toggles a detail row in the middle by shifting the tail, under 0.8x of a plain geometry build timed next to it (about 0.3-0.5x measured)", ({ annotate }) => {
    const grid = makeStore({ detail: detailRows, renderDetail: () => null, defaultData: rows, defaultDetailExpanded: { mode: "collapsed", ids: ["r10"] } });
    const build = () => variableGeometry(ROW_COUNT, () => undefined, 36, { detailOf: () => 0 });
    // One expand plus one collapse against two builds, so each sample times both directions.
    const expandAndCollapse = () => {
      grid.actions().toggleDetail(`r${ROW_COUNT / 2}`);
      grid.actions().toggleDetail(`r${ROW_COUNT / 2}`);
    };
    const buildTwice = () => {
      build();
      build();
    };
    // Fastest of each side over a fixed 25 rounds: 0.24-0.77 idle and under 16 busy processes, 0.89-1.00 with the geometry built twice.
    const { ratio } = fastestRatio(expandAndCollapse, buildTwice, 0.8, { warmup: 5, minRounds: 25, maxRounds: 25 });
    annotate(`mid toggle / plain geometry build ${ratio.toFixed(2)}, budget 0.8`);
    expect(ratio).toBeLessThan(0.8);
  });
});
