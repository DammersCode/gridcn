import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import {
  DataGridProvider,
  DataGridRoot,
  type ColumnDef,
  type DataChange,
  type DataGridSyncProps,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryOptions, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string; age: number };

const getRowId = (row: Row) => row.id;

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
];

const initialRows: Row[] = [
  { id: "a", name: "Alice", age: 30 },
  { id: "b", name: "Bob", age: 25 },
  { id: "c", name: "Cara", age: 40 },
];

function editChange(rowId: string, next: Row, prev: Row): DataChange<Row> {
  return {
    source: "edit",
    ops: [{ type: "update", rowId, row: next, prev, cells: [{ columnId: "name", value: next.name, prev: prev.name }] }],
  };
}

/**
 * Mounts the history plugin into a real controlled grid (consumer `data` + `onDataChange` echo,
 * like a real consumer), so the plugin's `onDataChange` observer and `Mount`-stashed api handle
 * both run for real. `commit` drives a change through the grid's public `commitChange` action;
 * `consumerSwap` reorders/rewrites the consumer's array with no grid write (no history entry).
 */
function setupHarness(historyOpts: UseDataGridHistoryOptions<Row> = {}, gridOpts: Partial<DataGridSyncProps<Row>> = {}) {
  let currentHistoryOpts = historyOpts;
  let currentGridOpts = gridOpts;
  let data: readonly Row[] = initialRows;
  const setData = (next: readonly Row[]) => {
    data = next;
  };
  let history: UseDataGridHistoryResult<Row> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;

  function Capture() {
    store = useDataGridStoreApi();
    return null;
  }

  function Harness() {
    const h = useDataGridHistory<Row>(currentHistoryOpts);
    history = h;
    return (
      <DataGridProvider
        data={data}
        columns={columns}
        getRowId={currentGridOpts.getRowId ?? getRowId}
        plugins={[h.plugin]}
        onDataChange={(next, change) => {
          setData(next);
          currentGridOpts.onDataChange?.(next, change);
        }}
        onSave={currentGridOpts.onSave}
        readOnly={currentGridOpts.readOnly}
      >
        <DataGridRoot aria-label="Test">
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  const view = render(<Harness />);
  return {
    history: () => history!,
    data: () => data,
    /** Drives a change through the grid's public `commitChange` action (one write, one emit, observer records). */
    commit: (change: DataChange<Row>) => act(() => store!.getState().actions.commitChange(change)),
    /** Consumer-side array rewrite with no grid write (an external sort or lazy refetch): no history entry. */
    consumerSwap: (next: readonly Row[]) => {
      setData(next);
      act(() => view.rerender(<Harness />));
    },
    setHistoryOpts: (opts: UseDataGridHistoryOptions<Row>) => {
      currentHistoryOpts = opts;
      act(() => view.rerender(<Harness />));
    },
    setGridOpts: (opts: Partial<DataGridSyncProps<Row>>) => {
      currentGridOpts = { ...currentGridOpts, ...opts };
      act(() => view.rerender(<Harness />));
    },
  };
}

afterEach(cleanup);

describe("useDataGridHistory", () => {
  it("round-trips a single edit through undo/redo", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Alicia" };

    h.commit(editChange("a", next, prev));
    expect(h.data()[0]!.name).toBe("Alicia");
    expect(h.history().canUndo).toBe(true);

    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.history().canUndo).toBe(false);
    expect(h.history().canRedo).toBe(true);

    act(() => h.history().redo());
    expect(h.data()[0]!.name).toBe("Alicia");
    expect(h.history().canRedo).toBe(false);
  });

  it("undoes a multi-row paste-style batch in one step", () => {
    const h = setupHarness();
    const prevA = initialRows[0]!;
    const prevB = initialRows[1]!;
    const nextA = { ...prevA, name: "X1" };
    const nextB = { ...prevB, name: "X2" };
    const batch: DataChange<Row> = {
      source: "paste",
      ops: [
        { type: "update", rowId: "a", row: nextA, prev: prevA, cells: [{ columnId: "name", value: "X1", prev: "Alice" }] },
        { type: "update", rowId: "b", row: nextB, prev: prevB, cells: [{ columnId: "name", value: "X2", prev: "Bob" }] },
      ],
    };

    h.commit(batch);
    expect(h.data().map((r) => r.name)).toEqual(["X1", "X2", "Cara"]);

    act(() => h.history().undo());
    expect(h.data().map((r) => r.name)).toEqual(["Alice", "Bob", "Cara"]);
  });

  it("undoes by row id after the consumer reorders the array (id-keyed, not index-keyed)", () => {
    const h = setupHarness();
    const prev = initialRows[0]!; // "a" / Alice, currently at index 0
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));

    // the consumer reorders the array in their own state without a grid write (e.g. an external
    // sort): no onDataChange batch, so no history entry — row "a" just moves to the end
    h.consumerSwap([h.data()[2]!, h.data()[1]!, h.data()[0]!]);
    expect(h.data().map((r) => r.id)).toEqual(["c", "b", "a"]);

    act(() => h.history().undo());
    const row = h.data().find((r) => r.id === "a")!;
    expect(row.name).toBe("Alice");
  });

  it("caps the undo stack at the given capacity", () => {
    const h = setupHarness({ capacity: 2 });
    const rows = [...initialRows];
    for (let i = 0; i < 3; i++) {
      const prev = rows[0]!;
      const next = { ...prev, name: `Edit ${i + 1}` };
      rows[0] = next;
      h.commit(editChange("a", next, prev));
    }
    expect(h.data()[0]!.name).toBe("Edit 3");

    // capacity 2: only the last 2 of 3 edits are undoable
    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Edit 2");
    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Edit 1");
    expect(h.history().canUndo).toBe(false);
  });

  it("keeps the stacks when capacity changes and trims to a smaller one", () => {
    const h = setupHarness({ capacity: 5 });
    const rows = [...initialRows];
    for (let i = 0; i < 3; i++) {
      const prev = rows[0]!;
      const next = { ...prev, name: `Edit ${i + 1}` };
      rows[0] = next;
      h.commit(editChange("a", next, prev));
    }
    h.setHistoryOpts({ capacity: 10 });
    expect(h.history().historySize).toBe(3);
    h.setHistoryOpts({ capacity: 2 });
    expect(h.history().historySize).toBe(2);
    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Edit 2");
  });

  it("discards the redo branch once a new change is pushed", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next1 = { ...prev, name: "First" };
    h.commit(editChange("a", next1, prev));
    act(() => h.history().undo());
    expect(h.history().canRedo).toBe(true);

    const next2 = { ...prev, name: "Second" };
    h.commit(editChange("a", next2, prev));

    expect(h.history().canRedo).toBe(false);
    act(() => h.history().redo()); // no-op: redo branch was discarded
    expect(h.data()[0]!.name).toBe("Second");
  });

  it("ignores changes tagged source 'history' so undo/redo never loop back into the stack", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));
    expect(h.history().historySize).toBe(1);

    // a second, history-sourced change applied straight through the grid records no entry
    const next2 = { ...next, name: "Loop" };
    h.commit({
      source: "history",
      ops: [{ type: "update", rowId: "a", row: next2, prev: next, cells: [{ columnId: "name", value: "Loop", prev: "Alicia" }] }],
    });
    expect(h.data()[0]!.name).toBe("Loop");
    expect(h.history().historySize).toBe(1);
  });

  it("does not record source 'stream' by default, so a live feed cannot evict the undo stack", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Tick" };
    h.commit({
      source: "stream",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Tick", prev: "Alice" }] }],
    });
    expect(h.data()[0]!.name).toBe("Tick");
    expect(h.history().canUndo).toBe(false);
  });

  it("does not re-render its host for a change it does not record", () => {
    const h = setupHarness();
    const before = h.history();
    const prev = initialRows[0]!;
    h.commit({
      source: "stream",
      ops: [{ type: "update", rowId: "a", row: { ...prev, name: "Tick" }, prev, cells: [{ columnId: "name", value: "Tick", prev: "Alice" }] }],
    });
    expect(h.history()).toBe(before);
  });
  it("records source 'stream' when recordSources opts in", () => {
    const h = setupHarness({ recordSources: ["edit", "stream"] });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Tick" };
    h.commit({
      source: "stream",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Tick", prev: "Alice" }] }],
    });
    expect(h.history().canUndo).toBe(true);
  });

  it("recordSources as a function edits the default list", () => {
    const h = setupHarness({ recordSources: (defaults) => [...defaults, "stream"] });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Tick" };
    h.commit({
      source: "stream",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Tick", prev: "Alice" }] }],
    });
    expect(h.history().canUndo).toBe(true);
    h.history().undo();
    h.commit(editChange("a", { ...prev, name: "Edit" }, prev));
    expect(h.history().canUndo).toBe(true);
  });

  it("recordSources can also drop a source that is recorded by default", () => {
    const h = setupHarness({ recordSources: ["row-operation"] });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("a", next, prev));
    expect(h.data()[0]!.name).toBe("Changed");
    expect(h.history().canUndo).toBe(false);
  });

  it("round-trips undo with an index-derived getRowId", () => {
    type OptionalIdRow = { id?: string; name: string; age: number };
    const rows: OptionalIdRow[] = [{ name: "Alice", age: 30 }, { name: "Bob", age: 25 }];
    const h = setupHarness(
      {},
      {
        getRowId: ((row: OptionalIdRow, index: number) => row.id ?? `row-${index}`),
        // `data` is injected through the harness's initial array; a second column is unused here, so
        // the test only needs the harness's own rows — swap them in via consumerSwap instead.
      },
    );
    h.consumerSwap(rows as Row[]);
    const prev = rows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit({
      source: "edit",
      ops: [{ type: "update", rowId: "row-0", row: next as Row, prev: prev as Row, cells: [{ columnId: "name", value: "Alicia", prev: "Alice" }] }],
    });
    expect((h.data() as readonly OptionalIdRow[])[0]!.name).toBe("Alicia");

    act(() => h.history().undo());
    expect((h.data() as readonly OptionalIdRow[])[0]!.name).toBe("Alice");
  });

  it("clear() empties both stacks", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("a", next, prev));
    expect(h.history().canUndo).toBe(true);

    act(() => h.history().clear());
    expect(h.history().canUndo).toBe(false);
    expect(h.history().canRedo).toBe(false);
  });

  it("record() skips an insert of a row that data already holds, with a development warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = setupHarness();
    const existing = initialRows[0]!;
    let applied = true;
    act(() => void (applied = h.history().record({ source: "app", ops: [{ type: "insert", rowId: "a", row: existing, index: 0 }] })));
    expect(applied).toBe(false);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("already holds"))).toHaveLength(1);
    expect(h.data()).toHaveLength(initialRows.length);
    expect(h.history().canUndo).toBe(false);
  });

  it("record() returns false and writes nothing on a read-only grid", () => {
    const h = setupHarness({}, { readOnly: true });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Zoe" };
    let applied = true;
    act(() => void (applied = h.history().record({ source: "app", ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Zoe", prev: "Alice" }] }] })));
    expect(applied).toBe(false);
    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.history().canUndo).toBe(false);
  });

  it("record() applies a programmatic change and registers it as one undo step", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Zoe" };
    const change: DataChange<Row> = {
      source: "app",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Zoe", prev: "Alice" }] }],
    };

    // record() applies the change through the grid itself; the consumer no longer applies it
    act(() => h.history().record(change));
    expect(h.data()[0]!.name).toBe("Zoe");
    expect(h.history().canUndo).toBe(true);
    expect(h.history().historySize).toBe(1); // one entry, not two

    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.history().canRedo).toBe(true);

    act(() => h.history().redo());
    expect(h.data()[0]!.name).toBe("Zoe");
  });

  it("record() accepts a labeled change and still round-trips through undo", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Zoe" };
    const change: DataChange<Row> = {
      source: "app",
      label: "Batch save rollback",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "Zoe", prev: "Alice" }] }],
    };
    act(() => h.history().record(change, "Batch save rollback"));
    expect(h.data()[0]!.name).toBe("Zoe");
    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Alice");
  });

  it("records source 'app' through commitChange by default", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "App" };
    h.commit({
      source: "app",
      ops: [{ type: "update", rowId: "a", row: next, prev, cells: [{ columnId: "name", value: "App", prev: "Alice" }] }],
    });
    expect(h.history().canUndo).toBe(true);
  });

  it("record() without a source stores the entry as app", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Recorded" };
    const sources: string[] = [];
    h.setGridOpts({ onDataChange: (_next, change) => sources.push(change.source) });
    act(() => {
      h.history().record({ ops: [{ type: "update", rowId: "a", row: next, prev }] });
    });
    expect(sources).toEqual(["app"]);
    expect(h.history().canUndo).toBe(true);
  });

  it("warns once in development when undo runs and the history plugin never mounted", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let history!: UseDataGridHistoryResult<Row>;
    function Unplugged() {
      history = useDataGridHistory<Row>();
      return (
        <DataGridProvider data={initialRows} columns={columns} getRowId={getRowId}>
          <DataGridRoot />
        </DataGridProvider>
      );
    }
    render(<Unplugged />);
    act(() => history.undo());
    act(() => history.undo());
    act(() => {
      history.record({ ops: [] });
    });
    const notMounted = warn.mock.calls.filter((c) => String(c[0]).includes("before the history plugin mounted"));
    warn.mockRestore();
    expect(notMounted).toHaveLength(1);
  });

  it("warns once in development when the history plugin never mounts, without any call", () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    function Unplugged() {
      useDataGridHistory<Row>();
      return (
        <DataGridProvider data={initialRows} columns={columns} getRowId={getRowId}>
          <DataGridRoot />
        </DataGridProvider>
      );
    }
    render(<Unplugged />);
    act(() => void vi.advanceTimersByTime(5000));
    const never = warn.mock.calls.filter((c) => String(c[0]).includes("never mounted"));
    warn.mockRestore();
    vi.useRealTimers();
    expect(never).toHaveLength(1);
  });

  it("does not warn about a missing plugin when the plugin mounted", () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setupHarness();
    act(() => void vi.advanceTimersByTime(5000));
    const never = warn.mock.calls.filter((c) => String(c[0]).includes("never mounted"));
    warn.mockRestore();
    vi.useRealTimers();
    expect(never).toHaveLength(0);
  });

  it("scroll mode with datasetKey: an undo whose rows are loaded logs no warning", () => {
    const warn = vi.spyOn(console, "warn");
    const sparse = (rowC: Row) => {
      const arr = new Array<Row | undefined>(3);
      arr[0] = initialRows[0]!;
      arr[2] = rowC;
      return arr;
    };
    const h = setupHarness(
      { datasetKey: "orders" },
      { getRowId: ((row: Row | undefined, index: number) => (row ? row.id : `hole-${index}`)) },
    );
    h.consumerSwap(sparse(initialRows[2]!) as Row[]);
    const prev = initialRows[2]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("c", next, prev));
    h.consumerSwap(sparse(next) as Row[]);
    act(() => h.history().undo());
    expect(h.data()[2]!.name).toBe("Cara");
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("sparse"))).toHaveLength(0);
    warn.mockRestore();
  });

  it("dev-warns once when undo needs a row that a hole hides", () => {
    const warn = vi.spyOn(console, "warn");
    // a hole at index 1, the shape of scroll-mode data with one unloaded range
    // (a real hole, not an undefined slot: array literals with `undefined` are dense)
    const sparse = (rowC: Row) => {
      const arr = new Array<Row | undefined>(3);
      arr[0] = initialRows[0]!;
      arr[2] = rowC;
      return arr;
    };
    const h = setupHarness(
      {},
      { getRowId: ((row: Row | undefined, index: number) => (row ? row.id : `hole-${index}`)) },
    );
    h.consumerSwap(sparse(initialRows[2]!) as Row[]);

    const prev = initialRows[2]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("c", next, prev));
    expect(warn).not.toHaveBeenCalled();

    // the grid's own write densified the hole into an explicit undefined; undo reads the store's
    // data at run time, so re-feed the consumer's sparse array (the lazy page the consumer owns)
    const hidden = () => {
      const arr = new Array<Row | undefined>(3);
      arr[0] = initialRows[0]!;
      return arr;
    };
    h.consumerSwap(hidden() as Row[]);
    act(() => h.history().undo());
    // the swap also trips the core's data-identity dev-warn; only the sparse-data one counts here
    const sparseWarns = () => warn.mock.calls.filter((c) => String(c[0]).includes("sparse")).length;
    expect(sparseWarns()).toBe(1);

    act(() => h.history().undo());
    // the once-per-app flag holds the second warn back
    expect(sparseWarns()).toBe(1);
    warn.mockRestore();
  });

  it("historySize tracks the undo stack across commit, undo, and clear", () => {
    const h = setupHarness();
    expect(h.history().historySize).toBe(0);
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("a", next, prev));
    expect(h.history().historySize).toBe(1);

    act(() => h.history().undo());
    expect(h.history().historySize).toBe(0);

    act(() => h.history().redo());
    expect(h.history().historySize).toBe(1);

    act(() => h.history().clear());
    expect(h.history().historySize).toBe(0);
  });

  it("clears both undo and redo stacks when datasetKey changes", () => {
    const h = setupHarness({ datasetKey: "A" });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("a", next, prev));
    expect(h.history().canUndo).toBe(true);

    act(() => h.history().undo());
    expect(h.history().canRedo).toBe(true);

    h.setHistoryOpts({ datasetKey: "B" });
    expect(h.history().canUndo).toBe(false);
    expect(h.history().canRedo).toBe(false);
    expect(h.history().historySize).toBe(0);
    // the data array itself is untouched — only the stacks clear
    expect(h.data()[0]!.name).toBe("Alice");
  });

  it("does not clear the stack on the initial mount when datasetKey is set", () => {
    const h = setupHarness({ datasetKey: "A" });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("a", next, prev));
    expect(h.history().canUndo).toBe(true);
    expect(h.history().historySize).toBe(1);
  });

  it("keeps history when datasetKey is stable across renders", () => {
    const h = setupHarness({ datasetKey: 7 });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Changed" };
    h.commit(editChange("a", next, prev));
    h.setHistoryOpts({ datasetKey: 7 });
    h.setHistoryOpts({ datasetKey: 7 });
    expect(h.history().canUndo).toBe(true);
    expect(h.history().historySize).toBe(1);
  });
});

describe("useDataGridHistory readOnly", () => {
  it("a read-only grid records nothing: writes are gated at the store", () => {
    const h = setupHarness({}, { readOnly: true });
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));
    expect(h.data()[0]!.name).toBe("Alice"); // the write was refused
    expect(h.history().canUndo).toBe(false);
  });

  it("undo/redo are no-ops while the grid is read-only, without losing the entry", () => {
    const h = setupHarness();
    const prev = initialRows[0]!;
    const next = { ...prev, name: "Alicia" };
    h.commit(editChange("a", next, prev));
    expect(h.history().canUndo).toBe(true);

    h.setGridOpts({ readOnly: true });
    act(() => h.history().undo());
    expect(h.history().canUndo).toBe(false);
    expect(h.history().historySize).toBe(1); // the entry is kept, not popped unapplied
    expect(h.data()[0]!.name).toBe("Alicia"); // the data is untouched

    h.setGridOpts({ readOnly: false });
    expect(h.history().canUndo).toBe(true);
    act(() => h.history().undo());
    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.history().canUndo).toBe(false);
    expect(h.history().canRedo).toBe(true);

    h.setGridOpts({ readOnly: true });
    expect(h.history().canRedo).toBe(false);
  });

  it("rollback reverts a failed change with source 'rollback' and leaves no dead undo entry", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    const change = editChange("a", { id: "a", name: "Alicia", age: 30 }, initialRows[0]!);
    h.commit(change);
    expect(h.history().historySize).toBe(1);

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]!.name).toBe("Alice");
    expect(seen.map((c) => c.source)).toEqual(["edit", "rollback"]);
    expect(h.history().historySize).toBe(0);
    expect(h.history().canRedo).toBe(false);
  });

  it("rollback reverts a failed change on a grid that turned read-only during the save", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    h.commit(editChange("a", { id: "a", name: "Alicia", age: 30 }, initialRows[0]!));
    h.setGridOpts({ readOnly: true });

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]!.name).toBe("Alice");
    expect(seen.map((c) => c.source)).toEqual(["edit", "rollback"]);
    expect(h.history().historySize).toBe(0);
  });
  it("a refused acknowledged change is reverted by the grid and its history entry is dropped", async () => {
    const h = setupHarness({}, { onSave: (() => Promise.resolve({ rejected: [{ rowId: "a" }] })) });
    h.commit(editChange("a", { id: "a", name: "Alicia", age: 30 }, initialRows[0]!));
    expect(h.history().historySize).toBe(1);
    await act(async () => {});
    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.history().historySize).toBe(0);
    expect(h.history().canUndo).toBe(false);
  });

  it("rollback of [update, delete] re-inserts the row as it was before the update", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    const a = initialRows[0]!;
    const renamed = { ...a, name: "Alicia" };
    h.commit({
      source: "edit",
      ops: [
        { type: "update", rowId: "a", row: renamed, prev: a },
        { type: "delete", rowId: "a", row: renamed, index: 0 },
      ],
    });
    expect(h.data().some((row) => row.id === "a")).toBe(false);

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]).toEqual(a);
  });

  it("rollback keeps later edits to other cells of the same row", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    const a = initialRows[0]!;
    const renamed = { ...a, name: "Alicia" };
    const aged = { ...renamed, age: 31 };
    h.commit(editChange("a", renamed, a));
    h.commit({
      source: "edit",
      ops: [{ type: "update", rowId: "a", row: aged, prev: renamed, cells: [{ columnId: "age", value: 31, prev: 30 }] }],
    });

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]).toEqual({ id: "a", name: "Alice", age: 31 });
  });

  it("rollback skips a cell whose value was overwritten later", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    const a = initialRows[0]!;
    const first = { ...a, name: "Alicia" };
    const second = { ...a, name: "Ali" };
    h.commit(editChange("a", first, a));
    h.commit(editChange("a", second, first));

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]!.name).toBe("Ali");
  });

  it("rollback reverts a whole-row update after the consumer re-created the row objects", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    const a = initialRows[0]!;
    const next = { ...a, name: "Alicia" };
    h.commit({ source: "edit", ops: [{ type: "update", rowId: "a", row: next, prev: a }] });
    h.consumerSwap(h.data().map((r) => ({ ...r })));

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]).toEqual(a);
  });

  it("rollback reverts every update op of one row, not only the last", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    const a = initialRows[0]!;
    const renamed = { ...a, name: "Alicia" };
    const aged = { ...renamed, age: 31 };
    h.commit({
      source: "edit",
      ops: [
        { type: "update", rowId: "a", row: renamed, prev: a, cells: [{ columnId: "name", value: "Alicia", prev: "Alice" }] },
        { type: "update", rowId: "a", row: aged, prev: renamed, cells: [{ columnId: "age", value: 31, prev: 30 }] },
      ],
    });

    act(() => h.history().rollback(seen[0]!));

    expect(h.data()[0]).toEqual(a);
  });

  it("rollback of a change the user already undid does not apply the inverse twice", () => {
    const seen: DataChange<Row>[] = [];
    const h = setupHarness({}, { onDataChange: (_next, change) => seen.push(change) });
    h.commit({ source: "delete", ops: [{ type: "delete", rowId: "b", row: initialRows[1]!, index: 1 }] });
    act(() => h.history().undo());
    expect(h.data().map((r) => r.id)).toEqual(["a", "b", "c"]);

    act(() => h.history().rollback(seen[0]!));

    expect(h.data().map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(h.history().canRedo).toBe(false);
  });

  it("a synchronous rollback inside onDataChange leaves no undo entry", () => {
    let rollback: UseDataGridHistoryResult<Row>["rollback"] | null = null;
    const h = setupHarness(
      {},
      {
        onDataChange: (_next, change) => {
          if (change.source === "edit") rollback?.(change);
        },
      },
    );
    rollback = (change) => h.history().rollback(change);

    h.commit(editChange("a", { id: "a", name: "Alicia", age: 30 }, initialRows[0]!));

    expect(h.data()[0]!.name).toBe("Alice");
    expect(h.history().historySize).toBe(0);
  });
});
