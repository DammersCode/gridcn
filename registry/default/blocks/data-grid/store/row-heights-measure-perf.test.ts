import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import * as rowGeometry from "../virtualization/row-geometry";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

const { variableGeometry } = rowGeometry;

type Row = { id: string; n: number };
const ROW_COUNT = 100_000;
const BATCH = 30;
const BATCHES = 20;
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const rows: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r${i}`, n: (i * 7919) % ROW_COUNT }));

afterEach(() => vi.restoreAllMocks());

function makeStore() {
  let rowHeightCalls = 0;
  const getRowHeight = () => (rowHeightCalls++, "auto" as const);
  const store = createDataGridStore({ columns, getRowId: (row: Row) => row.id, defaultData: rows, getRowHeight } as unknown as InternalSyncProps); // a test seed of the internal props
  let notifications = 0;
  store.subscribe(() => notifications++);
  let next = 0;
  /** One batch of row reports, as one frame of scrolling measures them: the next rows down, each taller than rowHeight. */
  const measureBatch = () => {
    const reports = new Map<string, number>();
    for (let k = 0; k < BATCH; k++, next++) reports.set(`r${next % ROW_COUNT}`, 60 + (next % 40));
    getInternalActions(store)._measureRows(reports);
  };
  return { store, measureBatch, notifications: () => notifications, rowHeightCalls: () => rowHeightCalls };
}

/** The heights the geometry reads, and the `getRowHeight` calls, over `BATCHES` measured batches. */
function readsOverBatches(grid: ReturnType<typeof makeStore>) {
  let heightReads = 0;
  vi.spyOn(rowGeometry, "variableGeometry").mockImplementation((count, heightOf, rowHeight, options) =>
    variableGeometry(count, (viewRow) => (heightReads++, heightOf(viewRow)), rowHeight, options),
  );
  const callsBefore = grid.rowHeightCalls();
  // the store read getRowHeight once, so a store that drops it cannot pass on a zero count
  expect(callsBefore).toBeGreaterThan(0);
  for (let i = 0; i < BATCHES; i++) grid.measureBatch();
  return { heightReads, rowHeightCalls: grid.rowHeightCalls() - callsBefore };
}

describe('measuring getRowHeight "auto" rows at 100k rows', () => {
  it("writes the store once per batch of reports", () => {
    const grid = makeStore();
    const before = grid.notifications();
    for (let i = 0; i < 20; i++) grid.measureBatch();
    expect(grid.notifications() - before).toBe(20);
    expect(grid.store.getState().rowGeometry.uniform).toBeNull();
  });

  it("re-lays out the unsorted view by reading only the measured rows of each batch", () => {
    const grid = makeStore();
    const total = grid.store.getState().rowGeometry.total;
    const reads = readsOverBatches(grid);
    expect(grid.store.getState().rowGeometry.total).toBeGreaterThan(total);
    // Each batch reads its 30 adjacent rows; a full prefix rebuild reads all 100k per batch.
    expect(reads).toEqual({ heightReads: BATCHES * BATCH, rowHeightCalls: 0 });
  });

  it("rebuilds a sorted view from the height cache, without calling getRowHeight again", () => {
    const grid = makeStore();
    grid.store.getState().actions.setSortState([{ columnId: "n", direction: "asc" }]);
    const reads = readsOverBatches(grid);
    // A sorted view has no partial reuse, so each batch reads every cached height once; a re-read would call getRowHeight 100k times per batch.
    expect(reads).toEqual({ heightReads: BATCHES * ROW_COUNT, rowHeightCalls: 0 });
  });
});
