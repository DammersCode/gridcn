import { describe, expect, it, vi } from "vitest";
import type { ColumnDef, SelectionState } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { createDataGridStore } from "./create-store";
import { createStore } from "zustand/vanilla";
import { getInternalActions } from "./internal-actions";
import { spreadSet } from "./group-view";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { ciFactor } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

// Shared GitHub Actions runners are several × slower than a dev machine; the ceilings guard the
// order of magnitude, not machine jitter (baseline + 20 %, recorded below).
const CI_FACTOR = ciFactor(2);

const DRAG_STEPS = 1000;
const ROW_COUNT = 100_000;

type WideRow = { id: string; v: number };

const getRowId = (row: WideRow) => row.id;

const columns: readonly ColumnDef<WideRow, unknown>[] = [
  { id: "v", header: "V", accessorKey: "v", type: "number" },
  { id: "x", header: "X" },
];

function makeRows(count: number): WideRow[] {
  // Nearly reverse-sorted on `v`: a sort moves almost every row.
  return Array.from({ length: count }, (_, i) => ({ id: String(i), v: (count - i) % 97 }));
}

const EMPTY_SELECTION: SelectionState = { anchor: null, range: null, rangeStack: [], rowIds: [], columnIds: [] };

function makeStore(rows: WideRow[], onSelectionChange?: (next: SelectionState) => void, extra: Partial<InternalSyncProps> = {}) {
  const init = { data: rows, columns, getRowId, selection: EMPTY_SELECTION, onSelectionChange, ...extra } as unknown as InternalSyncProps;
  return createDataGridStore(init);
}

/** A 1,000-row channel selection at view rows 0..999. */
function rowChannelSelection() {
  return {
    current: { cell: { row: 0, col: 0 }, range: { x: 0, y: 0, width: 1, height: 1 }, rangeStack: [] },
    rows: CompactSelection.fromArray(Array.from({ length: 1000 }, (_, i) => i)),
    columns: CompactSelection.empty(),
  };
}

describe("controlled selection perf (100k rows)", () => {
  it("keeps a controlled drag step (set + derive + echo sync) below the ceiling", () => {
    const rows = makeRows(ROW_COUNT);
    let emitted: SelectionState | null = null;
    const onSelectionChange = (next: SelectionState) => {
      emitted = next;
    };
    const store = makeStore(rows, onSelectionChange);
    const unsub = getInternalActions(store)._subscribeSelection();
    const props = { data: rows, columns, getRowId, selection: EMPTY_SELECTION, onSelectionChange } as unknown as InternalSyncProps;

    getInternalActions(store)._syncProps(props); // warmup: establishes the last-props references
    store.getState().actions.selectCellAt({ row: 0, col: 0 });
    getInternalActions(store)._syncProps({ ...props, selection: emitted! });

    const iterations = 3;
    const start = performance.now();
    for (let pass = 0; pass < iterations; pass++) {
      for (let step = 1; step < DRAG_STEPS; step++) {
        store.getState().actions.extendToAt({ row: step % 1000, col: 0 });
        getInternalActions(store)._syncProps({ ...props, selection: emitted! });
      }
    }
    const ms = (performance.now() - start) / (iterations * (DRAG_STEPS - 1));
    unsub();
    console.log(`controlled drag step at 100k rows: ${ms.toFixed(3)}ms/step`);
    // Baseline ~0.02 ms/step (one set, three corner refs, one early-return sync).
    expect(ms).toBeLessThan(0.1 * CI_FACTOR);
  }, 30_000);

  it("keeps a sort with a 1,000-row channel selection near the plain-sort cost", () => {
    const rows = makeRows(ROW_COUNT);
    const plain = makeStore(rows);
    const withSelection = makeStore(rows);
    withSelection.setState({ selection: rowChannelSelection() });

    let plainMs = 0;
    let remapMs = 0;
    const iterations = 3;
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      plain.getState().actions.setSorts([{ columnId: "v", direction: "asc" }]);
      plain.getState().actions.setSorts([{ columnId: "v", direction: "desc" }]);
      plainMs += performance.now() - t0;

      const t1 = performance.now();
      withSelection.getState().actions.setSorts([{ columnId: "v", direction: "asc" }]);
      withSelection.getState().actions.setSorts([{ columnId: "v", direction: "desc" }]);
      remapMs += performance.now() - t1;
    }
    plainMs /= iterations;
    remapMs /= iterations;
    console.log(`sort at 100k rows: plain ${plainMs.toFixed(2)}ms, with 1000-row channel ${remapMs.toFixed(2)}ms`);
    // The channel remap is O(channel): the overhead is a small fraction of the O(n log n) sort.
    expect(remapMs).toBeLessThan(plainMs * 1.5 + 20 * CI_FACTOR);
  }, 30_000);

  it("keeps an immediate updateCells tick with a 1,000-row channel selection small", () => {
    const rows = makeRows(ROW_COUNT);
    const store = makeStore(rows);
    store.getState().actions.setSorts([{ columnId: "v", direction: "asc" }]);
    store.setState({ selection: rowChannelSelection() });

    const t0 = performance.now();
    store.getState().actions.updateCells([{ rowId: "0", columnId: "v", value: 1_000_000_000 }], { source: "stream", reorder: "immediate" });
    const ms = performance.now() - t0;
    console.log(`immediate updateCells tick at 100k rows with 1000-row channel: ${ms.toFixed(2)}ms`);
    // The batch cost scales with the batch (1 row), not the row count or the channel.
    expect(ms).toBeLessThan(100 * CI_FACTOR);
  }, 30_000);
});

describe("hidden checked rows perf (100k rows)", () => {
  it("moves 100,000 checks into the hidden set and back through a filter change within the ceiling", () => {
    const store = makeStore(makeRows(ROW_COUNT), undefined, { checkedRowsLifetime: "across-filters" });
    store.getState().actions.setAllRowsChecked(true);
    const filter = [{ filterId: "f", columnId: "v", operator: "equals", value: 1000 }] as never;

    const t0 = performance.now();
    store.getState().actions.setFilters(filter);
    const hideMs = performance.now() - t0;
    expect(store.getState().hiddenCheckedRowIds.size).toBe(ROW_COUNT);
    expect(store.getState().selection.rows.length).toBe(0);

    const t1 = performance.now();
    store.getState().actions.setFilters([]);
    const restoreMs = performance.now() - t1;
    expect(store.getState().hiddenCheckedRowIds.size).toBe(0);
    expect(store.getState().selection.rows.length).toBe(ROW_COUNT);
    console.log(`100k checks through a filter: hide ${hideMs.toFixed(1)}ms, restore ${restoreMs.toFixed(1)}ms`);
    expect(hideMs).toBeLessThan(200 * CI_FACTOR);
    expect(restoreMs).toBeLessThan(200 * CI_FACTOR);
  }, 30_000);
});

describe("hidden checked rows with streaming (100k rows)", () => {
  it("keeps an immediate updateCells tick flat with 100,000 checked rows", () => {
    const tick = (store: ReturnType<typeof makeStore>, n: number) => {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        store.getState().actions.updateCells([{ rowId: String(i), columnId: "v", value: 1_000_000_000 + i }], { source: "stream", reorder: "immediate" });
      }
      return (performance.now() - t0) / n;
    };
    const plain = makeStore(makeRows(ROW_COUNT), undefined, { checkedRowsLifetime: "until-cleared" });
    const hidden = makeStore(makeRows(ROW_COUNT), undefined, { checkedRowsLifetime: "across-filters" });
    for (const store of [plain, hidden]) {
      store.getState().actions.setSorts([{ columnId: "v", direction: "asc" }]);
      store.getState().actions.setAllRowsChecked(true);
    }
    const plainMs = tick(plain, 20);
    const hiddenMs = tick(hidden, 20);
    console.log(`updateCells tick with 100k checks: plain ${plainMs.toFixed(2)}ms, hidden ${hiddenMs.toFixed(2)}ms`);
    expect(hiddenMs).toBeLessThan(plainMs * 2 + 10 * CI_FACTOR);
  }, 60_000);
});

describe("controlled selection perf (1M rows)", () => {
  it("emits select-all-once with an O(n) rowIds derivation over the 1M row channel", () => {
    const rows = makeRows(1_000_000);
    let emissions = 0;
    let emitted: SelectionState | null = null;
    const store = makeStore(rows, (next) => {
      emissions++;
      emitted = next;
    });
    const unsub = getInternalActions(store)._subscribeSelection();
    const t0 = performance.now();
    store.getState().actions.setAllRowsChecked(true);
    const ms = performance.now() - t0;
    unsub();

    expect(emissions).toBe(1);
    expect(emitted!.rowIds).toHaveLength(1_000_000);
    console.log(`row channel at 1M rows: ${ms.toFixed(1)}ms, rowIds length ${emitted!.rowIds.length}`);
    // O(n) rowIds over 1M rows: the ceiling guards against an accidental per-row allocation storm.
    expect(ms).toBeLessThan(2000 * CI_FACTOR);
  }, 30_000);
});

describe("store write copy (guard)", () => {
  it("copies the state by spread, not by zustand's Object.assign, which leaves a 100-key state in slow dictionary mode", () => {
    const store = makeStore(makeRows(10));
    const assign = vi.spyOn(Object, "assign");
    try {
      const first = store.getState();
      store.getState().actions.selectCellAt({ row: 1, col: 0 });
      const second = store.getState();
      store.setState({ selectionPointer: "touch" });
      expect(store.getState().activeCell).toEqual({ row: 1, col: 0 });
      expect(assign.mock.calls.filter(([, source]) => source === first || source === second)).toEqual([]);
    } finally {
      assign.mockRestore();
    }
  });

  it("merges a write onto the live state, so a store write made inside an updater stays", () => {
    const store = makeStore(makeRows(10));
    store.setState(() => {
      store.setState({ selectionPointer: "pen" });
      return { liveAnnouncement: null };
    });
    expect(store.getState().selectionPointer).toBe("pen");
  });

  it("merges onto the state read after the derive step, so a store write made inside derive stays", () => {
    const store = createStore<DataGridStoreState>(() => ({ selectionPointer: "mouse", liveAnnouncement: null }) as unknown as DataGridStoreState);
    const set = spreadSet(store.setState, store.getState, (_, patch) => {
      store.setState({ selectionPointer: "pen" });
      return patch;
    });
    set({ liveAnnouncement: null });
    expect(store.getState().selectionPointer).toBe("pen");
  });

  it("keeps store.setState a plain merge: an outside viewIndex write leaves groupLayout as it is", () => {
    const store = makeStore(makeRows(10));
    const held = { rows: [] } as unknown as DataGridStoreState["groupLayout"];
    store.setState({ groupLayout: held });
    store.setState({ viewIndex: [2, 1, 0] });
    expect(store.getState().groupLayout).toBe(held);
  });
});
