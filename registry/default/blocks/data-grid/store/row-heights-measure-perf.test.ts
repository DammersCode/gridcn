import { describe, expect, it } from "vitest";
import { fastestRatio, plainPrefix } from "../test/perf-budget.test-helper";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; n: number };
const ROW_COUNT = 100_000;
const BATCH = 30;
const BATCHES_PER_ROUND = 10;
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const rows: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r${i}`, n: (i * 7919) % ROW_COUNT }));

function makeStore() {
  const store = createDataGridStore({ columns, getRowId: (row: Row) => row.id, defaultData: rows, getRowHeight: () => "auto" } as unknown as InternalSyncProps); // a test seed of the internal props
  let notifications = 0;
  store.subscribe(() => notifications++);
  let next = 0;
  /** One batch of row reports, as one frame of scrolling measures them: the next rows down, each taller than rowHeight. */
  const measureBatch = () => {
    const reports = new Map<string, number>();
    for (let k = 0; k < BATCH; k++, next++) reports.set(`r${next % ROW_COUNT}`, 60 + (next % 40));
    getInternalActions(store)._measureRows(reports);
  };
  return { store, measureBatch, notifications: () => notifications };
}

let sink = 0;
const prefixOfAll = () => void (sink += plainPrefix(ROW_COUNT, (i) => 40 + (i % 3))[ROW_COUNT]!);

/** One measured batch against one full prefix build, from the fastest runs of each. */
function batchesPerPrefix(grid: ReturnType<typeof makeStore>, bound: number) {
  const runBatches = () => {
    for (let i = 0; i < BATCHES_PER_ROUND; i++) grid.measureBatch();
  };
  const ms = fastestRatio(runBatches, prefixOfAll, bound * BATCHES_PER_ROUND, { warmup: 3, maxRounds: 60 });
  return { ratio: ms.ratio / BATCHES_PER_ROUND, batchMs: ms.subjectMs / BATCHES_PER_ROUND, referenceMs: ms.referenceMs };
}

describe('measuring getRowHeight "auto" rows at 100k rows', () => {
  it("writes the store once per batch of reports", () => {
    const grid = makeStore();
    const before = grid.notifications();
    for (let i = 0; i < 20; i++) grid.measureBatch();
    expect(grid.notifications() - before).toBe(20);
    expect(grid.store.getState().rowGeometry.uniform).toBeNull();
  });

  it("re-lays out the unsorted view in a fraction of a full prefix build per batch", () => {
    const grid = makeStore();
    const total = grid.store.getState().rowGeometry.total;
    const ms = batchesPerPrefix(grid, 1);
    expect(grid.store.getState().rowGeometry.total).toBeGreaterThan(total);
    expect(sink).toBeGreaterThan(0);
    // Idle runs measured 0.45; a full prefix rebuild per batch measured 1.4.
    expect(ms.ratio, `batch ${ms.batchMs.toFixed(3)} ms, prefix ${ms.referenceMs.toFixed(3)} ms`).toBeLessThan(1);
  }, 30_000);

  it("rebuilds a sorted view at most a few full prefix builds per batch", () => {
    const grid = makeStore();
    grid.store.getState().actions.setSortState([{ columnId: "n", direction: "asc" }]);
    const ms = batchesPerPrefix(grid, 6);
    // A sorted view has no partial reuse, so each batch rebuilds the prefix from the cache: idle runs measured 1.7, a re-read of every height 24.
    expect(ms.ratio, `batch ${ms.batchMs.toFixed(3)} ms, prefix ${ms.referenceMs.toFixed(3)} ms`).toBeLessThan(6);
  }, 30_000);
});
