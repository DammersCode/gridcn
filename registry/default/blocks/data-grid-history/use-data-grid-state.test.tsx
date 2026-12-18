import { act, cleanup, render, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGrid, type ColumnDef, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridState, type UseDataGridStateOptions } from "./use-data-grid-state";

type Row = { id: string; name: string };

const defaultRows: Row[] = [
  { id: "a", name: "Alice" },
  { id: "b", name: "Bob" },
];

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

function editChange(rowId: string, next: Row, prev: Row): DataChange<Row> {
  return {
    source: "edit",
    ops: [{ type: "update", rowId, row: next, prev, cells: [{ columnId: "name", value: next.name, prev: prev.name }] }],
  };
}

/**
 * Mounts the hook's spreadable result onto a real `DataGrid`, so the history plugin's observer
 * (records the grid's writes) and `Mount` (stashes the api handle for the imperative triggers)
 * both run for real. `commit` drives a change through the grid's public `commitChange` action.
 */
function setup(defaultRowsArg: readonly Row[] = defaultRows, opts: UseDataGridStateOptions<Row> = { getRowId: (r) => r.id }) {
  let currentOpts = opts;
  let grid: ReturnType<typeof useDataGridState<Row>> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;

  function Capture() {
    store = useDataGridRawStore();
    return null;
  }

  function Harness() {
    const g = useDataGridState(defaultRowsArg, currentOpts);
    grid = g;
    return (
      <DataGrid {...g} columns={columns}>
        <Capture />
      </DataGrid>
    );
  }

  const view = render(<Harness />);
  return {
    grid: () => grid!,
    data: () => grid!.data,
    /** Drives a change through the grid's public `commitChange` action (one write, one emit, observer records). */
    commit: (change: DataChange<Row>) => act(() => store!.getState().actions.commitChange(change)),
    setOpts: (next: UseDataGridStateOptions<Row>) => {
      currentOpts = next;
      act(() => view.rerender(<Harness />));
    },
  };
}

afterEach(cleanup);

describe("useDataGridState", () => {
  it("returns a spreadable object wiring data + history for DataGrid", () => {
    const { result } = renderHook(() => useDataGridState(defaultRows, { getRowId: (r) => r.id }));
    expect(result.current.data).toEqual(defaultRows);
    expect(typeof result.current.getRowId).toBe("function");
    expect(typeof result.current.onDataChange).toBe("function");
    expect(result.current.plugins).toHaveLength(1);
    expect(result.current.plugins[0]!.name).toBe("history");
    expect(result.current.history.canUndo).toBe(false);
  });

  it("works without options: getRowId stays unset so the grid default applies, and rollback is exposed", () => {
    const { result } = renderHook(() => useDataGridState(defaultRows));
    expect(result.current.getRowId).toBeUndefined();
    expect(typeof result.current.history.rollback).toBe("function");
  });

  it("onDataChange updates data and history.undo/redo round-trip through the grid", () => {
    const h = setup();
    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Alicia" };

    h.commit(editChange("a", next, prev));
    // the controlled echo: the grid's write flowed back into the hook's data through onDataChange
    expect(h.data()[0]!.name).toBe("Alicia");
    expect(h.grid().history.canUndo).toBe(true);

    act(() => h.grid().history.undo());
    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.grid().history.canRedo).toBe(true);

    act(() => h.grid().history.redo());
    expect(h.data()[0]!.name).toBe("Alicia");
  });

  it("exposes history.clear to empty both stacks", () => {
    const h = setup();
    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));
    expect(h.grid().history.canUndo).toBe(true);

    act(() => h.grid().history.clear());
    expect(h.grid().history.canUndo).toBe(false);
    expect(h.grid().history.canRedo).toBe(false);
  });

  // Guards against reintroducing a render-phase reset keyed on defaultRows' identity: a caller that
  // doesn't memoize its rows array (e.g. `useDataGridState(makeRows(5), ...)`, a very natural
  // "quick start" usage of this exact hook) passes a fresh array every render — reacting to that
  // identity change with setState would infinite-loop ("Too many re-renders"). defaultRows is only
  // ever the SEED for the first render; callers who want a fresh dataset should remount (e.g. a
  // `key` on the owning component), not rely on this hook noticing a new array on its own.
  it("ignores a new defaultRows identity on every render (does not reset data, does not loop)", () => {
    let commits = 0;
    const { result, rerender } = renderHook(() => {
      useLayoutEffect(() => {
        commits++;
      });
      // a fresh array every render, on purpose — the anti-pattern this test guards against.
      return useDataGridState([...defaultRows], { getRowId: (r) => r.id });
    });
    const dataAfterMount = result.current.data;
    commits = 0;
    rerender();
    rerender();
    expect(commits).toBe(2);
    expect(result.current.data).toBe(dataAfterMount);
  });

  it("history.record applies a programmatic change to the hook-owned data as one undo step", () => {
    const h = setup();
    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Zoe" };

    act(() =>
      h.grid().history.record({
        source: "app",
        ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Zoe", prev: "Alice" }] }],
      }),
    );
    expect(h.data()[0]!.name).toBe("Zoe");
    expect(h.grid().history.canUndo).toBe(true);
    expect(h.grid().history.historySize).toBe(1); // one entry, not two

    act(() => h.grid().history.undo());
    expect(h.data()[0]!.name).toBe("Alice");

    act(() => h.grid().history.redo());
    expect(h.data()[0]!.name).toBe("Zoe");
  });

  it("history.record returns the result of useDataGridHistory's record", () => {
    const h = setup();
    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Zoe" };
    expectTypeOf(h.grid().history.record).returns.toEqualTypeOf<boolean>();

    let applied: boolean | undefined;
    act(() => {
      applied = h.grid().history.record({
        source: "app",
        ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Zoe", prev: "Alice" }] }],
      });
    });
    expect(applied).toBe(true);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let duplicateInsert: boolean | undefined;
    act(() => {
      duplicateInsert = h.grid().history.record({ source: "app", ops: [{ type: "insert", rowId: "b", row: defaultRows[1]!, index: 1 }] });
    });
    warn.mockRestore();
    expect(duplicateInsert).toBe(false);
  });

  // An unstable getRowId defeats useDataGridRowIdToViewRow's memoization (O(n) Map rebuild on
  // every render). getRowId must keep the same identity across re-renders as long as the
  // consumer's own getRowId does (here held stable across renders by a top-level function or a
  // useCallback-wrapped one).
  it("returns a stable getRowId identity across re-renders", () => {
    const stableGetRowId = (r: Row) => r.id;
    const { result, rerender } = renderHook(() => useDataGridState(defaultRows, { getRowId: stableGetRowId }));
    const first = result.current.getRowId;
    rerender();
    rerender();
    expect(result.current.getRowId).toBe(first);
  });

  it("keeps the getRowId identity for an inline getRowId and calls the latest one", () => {
    let prefix = "x";
    const { result, rerender } = renderHook(() => useDataGridState(defaultRows, { getRowId: (r) => `${prefix}${r.id}` }));
    const first = result.current.getRowId;
    prefix = "y";
    rerender();
    expect(result.current.getRowId).toBe(first);
    expect(result.current.getRowId!(defaultRows[0]!, 0)).toBe("ya");
  });

  it("history.historySize tracks the undo stack", () => {
    const h = setup();
    expect(h.grid().history.historySize).toBe(0);

    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));
    expect(h.grid().history.historySize).toBe(1);

    act(() => h.grid().history.undo());
    expect(h.grid().history.historySize).toBe(0);

    act(() => h.grid().history.clear());
    expect(h.grid().history.historySize).toBe(0);
  });

  it("clears the stack when datasetKey changes between renders", () => {
    const getRowId = (r: Row) => r.id;
    const h = setup(defaultRows, { getRowId, datasetKey: "A" });
    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));
    expect(h.grid().history.canUndo).toBe(true);
    expect(h.grid().history.historySize).toBe(1);

    h.setOpts({ getRowId, datasetKey: "B" });
    expect(h.grid().history.canUndo).toBe(false);
    expect(h.grid().history.historySize).toBe(0);
  });

  it("forwards recordSources to the history", () => {
    const h = setup(defaultRows, { getRowId: (r) => r.id, recordSources: (defaults) => [...defaults, "stream"] });
    const prev = defaultRows[0]!;
    const next = { ...prev, name: "Tick" };
    h.commit({
      source: "stream",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Tick", prev: "Alice" }] }],
    });
    expect(h.grid().history.canUndo).toBe(true);
  });
});

describe("useDataGridState reset", () => {
  const reloaded: Row[] = [
    { id: "a", name: "Ann" },
    { id: "b", name: "Bea" },
  ];

  /** One entry on each stack: two edits, then one undo. */
  function setupWithBothStacks(opts?: UseDataGridStateOptions<Row>) {
    const h = setup(defaultRows, opts);
    h.commit(editChange("a", { id: "a", name: "Alicia" }, defaultRows[0]!));
    h.commit(editChange("b", { id: "b", name: "Bobby" }, defaultRows[1]!));
    act(() => h.grid().history.undo());
    return h;
  }

  it("replaces the rows and clears both stacks by default", () => {
    const h = setupWithBothStacks();
    act(() => h.grid().history.reset(reloaded));
    expect(h.data()).toEqual([
      { id: "a", name: "Ann" },
      { id: "b", name: "Bea" },
    ]);
    expect(h.grid().history.historySize).toBe(0);
    expect(h.grid().history.canUndo).toBe(false);
    expect(h.grid().history.canRedo).toBe(false);
  });

  it("keeps both stacks with keepHistory and records no entry of its own", () => {
    const h = setupWithBothStacks();
    act(() => h.grid().history.reset(reloaded, { keepHistory: true }));
    expect(h.data()).toEqual([
      { id: "a", name: "Ann" },
      { id: "b", name: "Bea" },
    ]);
    expect(h.grid().history.historySize).toBe(1);
    expect(h.grid().history.canRedo).toBe(true);
  });

  it("an undo for a row that the reset removed applies nothing and reports rows-gone", () => {
    const onSkip = vi.fn();
    const h = setup(defaultRows, { getRowId: (r) => r.id, onSkip });
    h.commit(editChange("b", { id: "b", name: "Bobby" }, defaultRows[1]!));
    act(() => h.grid().history.reset([{ id: "a", name: "Ann" }], { keepHistory: true }));

    act(() => h.grid().history.undo());

    expect(onSkip).toHaveBeenCalledWith({ direction: "undo", reason: "rows-gone", rowIds: ["b"] });
    expect(h.data()).toEqual([{ id: "a", name: "Ann" }]);
    expect(h.grid().history.historySize).toBe(0);
  });

  it("lets an undo in the same tick as the reset see the reset rows", () => {
    const onSkip = vi.fn();
    const h = setup(defaultRows, { getRowId: (r) => r.id, onSkip });
    h.commit(editChange("b", { id: "b", name: "Bobby" }, defaultRows[1]!));
    act(() => {
      h.grid().history.reset([{ id: "a", name: "Ann" }], { keepHistory: true });
      h.grid().history.undo();
    });

    expect(onSkip).toHaveBeenCalledWith({ direction: "undo", reason: "rows-gone", rowIds: ["b"] });
    expect(h.data()).toEqual([{ id: "a", name: "Ann" }]);
  });

  it("calls no onDataChange and shows the rows in the grid", () => {
    const onDataChange = vi.fn();
    let grid!: ReturnType<typeof useDataGridState<Row>>;
    let store: StoreApi<DataGridStoreState> | null = null;
    function Capture() {
      store = useDataGridRawStore();
      return null;
    }
    function Harness() {
      grid = useDataGridState(defaultRows, { getRowId: (r) => r.id });
      return (
        <DataGrid {...grid} columns={columns} onDataChange={onDataChange}>
          <Capture />
        </DataGrid>
      );
    }
    render(<Harness />);
    act(() => grid.history.reset(reloaded));
    expect(onDataChange).not.toHaveBeenCalled();
    expect(store!.getState().data).toEqual([
      { id: "a", name: "Ann" },
      { id: "b", name: "Bea" },
    ]);
  });

  it("keeps one reset identity across renders and calls", () => {
    const { result, rerender } = renderHook(() => useDataGridState(defaultRows, { getRowId: (r) => r.id }));
    const first = result.current.history.reset;
    rerender();
    act(() => result.current.history.reset(reloaded));
    expect(result.current.history.reset).toBe(first);
  });
});

describe("useDataGridState plugins option", () => {
  it("merges the given plugins before the history plugin and keeps the array stable for equal entries", () => {
    const extra = { name: "extra" };
    const { result, rerender } = renderHook(() => useDataGridState(defaultRows, { plugins: [extra] }));
    const first = result.current.plugins;
    expect(first).toHaveLength(2);
    expect(first[0]).toBe(extra);
    expect(first[1]!.name).toBe("history");
    rerender();
    expect(result.current.plugins).toBe(first);
  });

  it("settles with an inline plugin object, which is a new entry on every render", () => {
    const { result, rerender } = renderHook(() => useDataGridState(defaultRows, { plugins: [{ name: "inline" }] }));
    rerender();
    rerender();
    expect(result.current.plugins.map((plugin) => plugin.name)).toEqual(["inline", "history"]);
  });

  it("a second grid that gets only the hook's data does not join the hook", () => {
    let preview: StoreApi<DataGridStoreState> | null = null;
    function CapturePreview() {
      preview = useDataGridRawStore();
      return null;
    }
    function TwoGrids() {
      const grid = useDataGridState(defaultRows, { getRowId: (r) => r.id });
      return (
        <>
          <DataGrid {...grid} columns={columns} />
          <DataGrid data={grid.data} columns={columns} readOnly>
            <CapturePreview />
          </DataGrid>
        </>
      );
    }
    render(<TwoGrids />);
    const state = preview!.getState();
    expect(state.onDataChange).toBeUndefined();
    expect(state.plugins.list.map((plugin) => plugin.name)).toEqual([]);
  });
});
