import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { createRowIndexCache } from "./row-index";
import { pairedMedian } from "../test/perf-budget.test-helper";
import type { DataGridStoreState, InternalSyncProps } from "./types";

type Row = { id: string; name: string; score: number };
type Store = ReturnType<typeof createDataGridStore>;

const OP_ROWS = 1_000;
const columns = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "score", header: "Score", accessorKey: "score", type: "number" },
];
let created = 0;

/** A controlled grid like the benchmark's: `onDataChange` hands every write back as the `data` prop. */
function mount(count: number): Store {
  const data: Row[] = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${i}`, score: i % 100 }));
  let props = {
    data,
    onDataChange: (next: readonly Row[]) => {
      props = { ...props, data: next };
      getInternalActions(store)._syncProps(props);
    },
    columns,
    getRowId: (row: Row) => row.id,
    createRow: (index: number): Row => ({ id: `new-${++created}`, name: "new", score: index % 100 }),
    duplicateRow: (row: Row): Row => ({ ...row, id: `${row.id}-copy-${++created}` }),
  } as unknown as InternalSyncProps; // a test seed of the internal props
  const store = createDataGridStore(props);
  getInternalActions(store)._syncConfig(props);
  getInternalActions(store)._syncProps(props);
  getInternalActions(store)._armWrites();
  return store;
}

/** The ids of `OP_ROWS` view rows from the middle of the view. */
function middleIds(s: DataGridStoreState): string[] {
  const first = Math.floor(s.viewIndex.length / 2);
  return s.viewIndex.slice(first, first + OP_ROWS).map((dataIndex) => s.getRowId(s.data[dataIndex], dataIndex));
}

type Times = { insert: number; delete: number; duplicate: number };

/** One insert, delete, and duplicate of `OP_ROWS` rows in the middle; a last untimed delete brings the row count back. */
function round(store: Store): Times {
  const at = Math.floor(store.getState().viewIndex.length / 2);
  let start = performance.now();
  store.getState().actions.insertRowsAt(at, OP_ROWS, "above");
  const insert = performance.now() - start;
  let ids = middleIds(store.getState());
  start = performance.now();
  store.getState().actions.deleteRows(ids);
  const deleted = performance.now() - start;
  ids = middleIds(store.getState());
  start = performance.now();
  store.getState().actions.duplicateRows(ids);
  const duplicate = performance.now() - start;
  store.getState().actions.deleteRows((store.getState().data as Row[]).flatMap((row) => (row.id.includes("-copy-") ? [row.id] : [])));
  return { insert, delete: deleted, duplicate };
}

function fastest(store: Store, rounds: number): Times {
  const best: Times = { insert: Infinity, delete: Infinity, duplicate: Infinity };
  for (let i = 0; i < rounds; i++) {
    const times = round(store);
    for (const op of ["insert", "delete", "duplicate"] as const) best[op] = Math.min(best[op], times[op]);
  }
  return best;
}

describe("1,000-row insert, delete, and duplicate", () => {
  let small: Store;
  let large: Store;
  beforeAll(() => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    small = mount(1_000);
    large = mount(100_000);
  });
  afterAll(() => vi.unstubAllGlobals());

  // Idle runs measured insert 0.2, delete 0.6, duplicate 0.7 (0.9 under coverage); a full id map per insert measured 1.2, per delete 1.6, per duplicate 1.5 (3.3 with a Map view inverse).
  const MAX_ID_MAPS: Times = { insert: 0.6, delete: 1.2, duplicate: 1.2 };

  it("costs at 100k rows less than one id map of the rows on top of its cost at 1k rows", () => {
    const before = large.getState().data.length;
    fastest(small, 3);
    fastest(large, 2);
    const ms = { small: fastest(small, 7), large: fastest(large, 7) };
    // Same-run reference: an id map of every row, built by the grid's own code, so coverage instruments both alike.
    const { data, getRowId } = large.getState();
    let idMap = Infinity;
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      createRowIndexCache().resolve(data, getRowId);
      idMap = Math.min(idMap, performance.now() - start);
    }
    expect(large.getState().data.length, "the rounds leave the row count").toBe(before);
    for (const op of ["insert", "delete", "duplicate"] as const) {
      const maps = (ms.large[op] - ms.small[op]) / idMap;
      expect(maps, `${op} 1k ${ms.small[op].toFixed(2)} ms, 100k ${ms.large[op].toFixed(2)} ms, id map ${idMap.toFixed(2)} ms`).toBeLessThan(MAX_ID_MAPS[op]);
    }
  }, 60_000);

  it("does not get slower over 10 reruns", () => {
    const fresh = mount(100_000);
    const totals: number[] = [];
    for (let i = 0; i < 10; i++) {
      const times = round(fresh);
      totals.push(times.insert + times.delete + times.duplicate);
    }
    const first = Math.min(...totals.slice(0, 3));
    const last = Math.min(...totals.slice(-3));
    // Idle runs measured 0.97 to 1.03.
    expect(last / first, `first reruns ${first.toFixed(2)} ms, last reruns ${last.toFixed(2)} ms`).toBeLessThan(1.3);
  }, 60_000);
});

describe("the first stream tick on a cold row id map", () => {
  it("costs well under one full id map build at 400k rows", () => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    try {
      const store = mount(400_000);
      const { dataWrite } = store.getState();
      let seed = 0;
      const tick = () => {
        dataWrite.rowIndexCache.invalidate();
        const patches = Array.from({ length: 500 }, () => ({ rowId: `r${(seed = (seed * 7919 + 104_729) % 400_000)}`, columnId: "score", value: seed % 100 }));
        store.getState().actions.updateCells(patches, { source: "stream" });
      };
      const fullMap = () => {
        const { data, getRowId } = store.getState();
        createRowIndexCache().resolve(data, getRowId);
      };
      tick();
      fullMap();
      const ratio = pairedMedian(tick, fullMap, (tickMs, mapMs) => tickMs / mapMs, 7);
      // Idle runs measured 0.35 to 0.37; a tick that builds the whole map measured 0.93.
      expect(ratio, "cold tick / full id map").toBeLessThan(0.6);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);
});
