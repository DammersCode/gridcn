import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { CellRef, ColumnDef } from "../types";
import {
  DataGridProvider,
  useDataGridInternalActions,
  useDataGridRowCellState,
  useDataGridStoreApi,
  type DataGridSyncProps,
} from "../store";
import { flashCellKey } from "./compute";

type Row = { id: string; name: string; age: number };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
];

function rows(): Row[] {
  return [
    { id: "1", name: "Charlie", age: 30 },
    { id: "2", name: "Alice", age: 25 },
    { id: "3", name: "Bob", age: 40 },
  ];
}

function makeWrapper(overrides: Partial<DataGridSyncProps<Row>> = {}) {
  const data = rows();
  return function Wrapper({ children }: { children: ReactNode }) {
    return <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} {...overrides}>{children}</DataGridProvider>;
  };
}

const cell = (viewRow: number, columnId: string): CellRef => ({ rowId: rows()[viewRow]!.id, columnId });
const key = (viewRow: number, columnId: string) => flashCellKey(cell(viewRow, columnId).rowId, columnId);

function useHarness() {
  return {
    actions: useDataGridInternalActions(),
    api: useDataGridStoreApi(),
    rowCellState: useDataGridRowCellState(0),
  };
}

describe("flashCells (transient write-pulse)", () => {
  it("keys a flash by row identity, so a sort moves the pulse with its row", () => {
    const { result } = renderHook(
      () => ({ actions: useDataGridInternalActions(), row0: useDataGridRowCellState(0), row2: useDataGridRowCellState(2) }),
      { wrapper: makeWrapper() },
    );

    act(() => {
      result.current.actions.flashCells([{ rowId: "1", columnId: "name" }]);
    });
    expect(result.current.row0.flashingCols?.has(0)).toBe(true);

    // sorting by name moves Charlie (id "1") from view row 0 to view row 2
    act(() => {
      result.current.actions.toggleSort("name");
    });
    expect(result.current.row0.flashingCols).toBeNull();
    expect(result.current.row2.flashingCols?.has(0)).toBe(true);
  });

  it("adds keys and derives the row's flashingCols from them", () => {
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });

    act(() => {
      result.current.actions.flashCells([cell(0, "name"), cell(0, "age")]);
    });

    const s = result.current.api.getState();
    expect(s.flashingCells.has(key(0, "name"))).toBe(true);
    expect(s.flashingCells.has(key(0, "age"))).toBe(true);
    expect(result.current.rowCellState.flashingCols?.has(0)).toBe(true);
    expect(result.current.rowCellState.flashingCols?.has(1)).toBe(true);
  });

  it("lifts the keys after the default 1400 ms", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });

    act(() => {
      result.current.actions.flashCells([cell(0, "name"), cell(1, "age")]);
    });
    expect(result.current.api.getState().flashingCells.size).toBe(2);

    act(() => {
      vi.advanceTimersByTime(1399);
    });
    expect(result.current.api.getState().flashingCells.size).toBe(2);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.api.getState().flashingCells.size).toBe(0);
    vi.useRealTimers();
  });

  it("a re-flash of a live key restarts its full duration", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });

    act(() => {
      result.current.actions.flashCells([cell(0, "name")]);
    });
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    act(() => {
      result.current.actions.flashCells([cell(0, "name")]);
    });
    // 1 ms past the ORIGINAL deadline: the key would be gone if the first timer survived the re-flash.
    act(() => {
      vi.advanceTimersByTime(201);
    });
    expect(result.current.api.getState().flashingCells.has(key(0, "name"))).toBe(true);
    // and the re-flashed key lifts at its OWN deadline (1200 + 1400).
    act(() => {
      vi.advanceTimersByTime(1199);
    });
    expect(result.current.api.getState().flashingCells.has(key(0, "name"))).toBe(false);
    vi.useRealTimers();
  });

  it("a re-flash of a live key leaves the set for one frame, so the pulse plays again", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const seen: boolean[] = [];
    result.current.api.subscribe((state) => seen.push(state.flashingCells.has(key(0, "name"))));

    act(() => {
      result.current.actions.flashCells([cell(0, "name")]);
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    act(() => {
      result.current.actions.flashCells([cell(0, "name")]);
    });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(seen).toEqual([true, false, true]);
    vi.useRealTimers();
  });

  it("lifts many cells flashed in one call with one store write", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const cells = [cell(0, "name"), cell(1, "name"), cell(2, "name"), cell(0, "age"), cell(1, "age")];
    act(() => {
      result.current.actions.flashCells(cells);
    });
    expect(vi.getTimerCount()).toBe(1);
    let writes = 0;
    result.current.api.subscribe((state, prev) => {
      if (state.flashingCells !== prev.flashingCells) writes += 1;
    });
    act(() => {
      vi.advanceTimersByTime(1400);
    });
    expect(writes).toBe(1);
    expect(result.current.api.getState().flashingCells.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it.each([undefined, "immediate"] as const)("a flash tick (reorder %s) writes the data and the flash in one store notification", (reorder) => {
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const notifications: { data: boolean; flash: boolean }[] = [];
    const unsubscribe = result.current.api.subscribe((state, prev) => notifications.push({ data: state.data !== prev.data, flash: state.flashingCells !== prev.flashingCells }));
    act(() => {
      result.current.actions.updateCells([{ rowId: "1", columnId: "age", value: 31 }], { source: "stream", flash: true, reorder });
    });
    unsubscribe();
    expect(notifications).toEqual([{ data: true, flash: true }]);
  });

  it("a flash tick that re-sorts on the full-rebuild path writes the data, the view and the flash in one store notification", () => {
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    act(() => {
      result.current.actions.setSortState([{ columnId: "age", direction: "asc" }]);
    });
    const notifications: { data: boolean; view: boolean; flash: boolean }[] = [];
    const unsubscribe = result.current.api.subscribe((state, prev) => notifications.push({ data: state.data !== prev.data, view: state.viewIndex !== prev.viewIndex, flash: state.flashingCells !== prev.flashingCells }));
    act(() => {
      result.current.actions.updateCells([{ rowId: "2", columnId: "age", value: 50 }], { source: "stream", flash: true, reorder: "immediate" });
    });
    unsubscribe();
    expect(notifications).toEqual([{ data: true, view: true, flash: true }]);
    expect(result.current.api.getState().flashingCells.has(flashCellKey("2", "age"))).toBe(true);
  });

  it("respects a custom duration", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });

    act(() => {
      result.current.actions.flashCells([cell(0, "name")], 500);
    });
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(result.current.api.getState().flashingCells.has(key(0, "name"))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.api.getState().flashingCells.has(key(0, "name"))).toBe(false);
    vi.useRealTimers();
  });

  it("an empty key list is a no-op that keeps the shared empty-set identity", () => {
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const before = result.current.api.getState().flashingCells;

    act(() => {
      result.current.actions.flashCells([]);
    });

    expect(result.current.api.getState().flashingCells).toBe(before);
  });

  it("unrelated updates leave the empty-set identity and row state untouched", () => {
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const before = result.current.api.getState().flashingCells;
    const rowBefore = result.current.rowCellState;

    act(() => {
      result.current.actions.selectCellAt({ col: 0, row: 1 });
    });

    expect(result.current.api.getState().flashingCells).toBe(before);
    expect(rowBefore.flashingCols).toBeNull();
    expect(result.current.rowCellState.flashingCols).toBeNull();
  });

  it("_pruneFlashingCells drops keys whose row left the kept window, keeps the rest", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useHarness(), { wrapper: makeWrapper() });

    act(() => {
      result.current.actions.flashCells([cell(0, "name"), cell(2, "age"), cell(2, "name"), { rowId: "gone", columnId: "age" }]);
    });
    act(() => {
      result.current.actions._pruneFlashingCells([0, 1, 2]);
    });

    const s = result.current.api.getState();
    expect(s.flashingCells.has(key(0, "name"))).toBe(true);
    expect(s.flashingCells.has(key(2, "age"))).toBe(true);
    expect(s.flashingCells.has(key(2, "name"))).toBe(true);
    expect(s.flashingCells.has(flashCellKey("gone", "age"))).toBe(false);
    expect(s.flashingCells.size).toBe(3);

    act(() => {
      vi.advanceTimersByTime(1400);
    });
    unmount();
    vi.useRealTimers();
  });

  it("_pruneFlashingCells is a no-op (same identity) when no flash is active", () => {
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const before = result.current.api.getState().flashingCells;

    act(() => {
      result.current.actions._pruneFlashingCells([0, 1]);
    });

    expect(result.current.api.getState().flashingCells).toBe(before);
  });

  it("a pruned key never re-lands when its timer fires", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHarness(), { wrapper: makeWrapper() });

    act(() => {
      result.current.actions.flashCells([{ rowId: "gone", columnId: "name" }]);
    });
    act(() => {
      result.current.actions._pruneFlashingCells([0, 1]);
    });
    expect(result.current.api.getState().flashingCells.size).toBe(0);

    // the pending timer still fires later — it must not resurrect the key or churn the set.
    const setBefore = result.current.api.getState().flashingCells;
    act(() => {
      vi.advanceTimersByTime(1400);
    });
    expect(result.current.api.getState().flashingCells).toBe(setBefore);
    vi.useRealTimers();
  });

  it("flashing one row leaves a sibling row's derived state referentially untouched", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(
      () => ({
        actions: useDataGridInternalActions(),
        row0: useDataGridRowCellState(0),
        row1: useDataGridRowCellState(1),
      }),
      { wrapper: makeWrapper() },
    );
    const row1Before = result.current.row1;

    act(() => {
      result.current.actions.flashCells([cell(0, "name")]);
    });

    // row 1's derived object keeps its identity — the flash never reaches it.
    expect(result.current.row1).toBe(row1Before);
    expect(result.current.row0.flashingCols?.has(0)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1400);
    });
    unmount();
    vi.useRealTimers();
  });

  it("an unmounted grid keeps no flash timer or replay frame alive", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useHarness(), { wrapper: makeWrapper() });
    const api = result.current.api;
    act(() => {
      result.current.actions.flashCells([{ rowId: "1", columnId: "name" }]);
      result.current.actions.flashCells([{ rowId: "1", columnId: "name" }]);
    });
    unmount();
    const writes = vi.fn();
    api.subscribe(writes);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(writes).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
