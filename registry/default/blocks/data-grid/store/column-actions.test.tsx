import { act, render } from "@testing-library/react";
import { StrictMode, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, SortSpec } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { getInternalActions } from "./internal-actions";
import type { DataGridColumnActions } from "./sync-props-types";

type Row = { id: string; a: string; b: string; c: string };
type Col = ColumnDef<Row, unknown>;
const col = (id: string): Col => ({ id, header: id.toUpperCase(), accessorKey: id as keyof Row });
const rows: Row[] = [{ id: "1", a: "x", b: "y", c: "z" }];

type Calls = { insert: unknown[][]; rename: unknown[][]; remove: unknown[][]; move: unknown[][] };

/** An app that owns `columns` and applies each column action. */
function mount(extra: Partial<DataGridSyncProps<Row>> = {}, opts: { withMove?: boolean; start?: Col[]; strict?: boolean; onInsert?: (id: string, store: StoreApi<DataGridStoreState>) => void } = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  const calls: Calls = { insert: [], rename: [], remove: [], move: [] };
  let next = 0;
  let setColumns!: Dispatch<SetStateAction<Col[]>>;
  function App() {
    const [columns, set] = useState<Col[]>(opts.start ?? [col("a"), col("b"), col("c")]);
    useEffect(() => {
      setColumns = set;
    }, []);
    const actions: DataGridColumnActions<Row> = {
      insert: (at) => {
        calls.insert.push([at]);
        const added = at.column ?? col(`n${next++}`);
        setColumns((cs) => [...cs.slice(0, at.index), added, ...cs.slice(at.index)]);
        opts.onInsert?.(added.id, api!);
      },
      rename: (id, title) => {
        calls.rename.push([id, title]);
        setColumns((cs) => cs.map((c) => (c.id === id ? { ...c, header: title } : c)));
      },
      remove: (ids) => {
        calls.remove.push([ids]);
        setColumns((cs) => cs.filter((c) => !ids.includes(c.id)));
      },
      ...(opts.withMove === false
        ? {}
        : {
            move: (id: string, toIndex: number) => {
              calls.move.push([id, toIndex]);
              setColumns((cs) => {
                const moved = cs.find((c) => c.id === id)!;
                const rest = cs.filter((c) => c.id !== id);
                return [...rest.slice(0, toIndex), moved, ...rest.slice(toIndex)];
              });
            },
          }),
    };
    return (
      <DataGridProvider columns={columns} getRowId={(r: Row) => r.id} defaultData={rows} columnActions={actions} {...extra}>
        <Probe />
      </DataGridProvider>
    );
  }
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const { unmount } = render(opts.strict ? <StrictMode><App /></StrictMode> : <App />);
  const store = api!;
  const ids = () => store.getState().visibleColumns.map((c) => c.id);
  return { store, calls, ids, setColumns, unmount, internal: () => getInternalActions(store) };
}

describe("columnActions.insert", () => {
  it("calls insert once with the position next to the anchor", () => {
    const { calls, ids, internal } = mount();
    act(() => internal()._insertColumn("b", "right"));
    expect(calls.insert).toEqual([[{ index: 2, side: "right", anchorColumnId: "b", count: 1 }]]);
    expect(ids()).toEqual(["a", "b", "n0", "c"]);
    act(() => internal()._insertColumn("a", "left"));
    expect(calls.insert[1]).toEqual([{ index: 0, side: "left", anchorColumnId: "a", count: 1 }]);
    expect(ids()).toEqual(["n1", "a", "b", "n0", "c"]);
  });

  it("adds a column at the end without an anchor", () => {
    const { calls, ids, internal } = mount();
    act(() => internal()._insertColumn(null, "right"));
    expect(calls.insert).toEqual([[{ index: 3, side: "right", anchorColumnId: null, count: 1 }]]);
    expect(ids()).toEqual(["a", "b", "c", "n0"]);
  });

  it("shows a new column next to its neighbor after a local column order", () => {
    const { ids, store, internal } = mount({}, { withMove: false });
    act(() => void store.getState().actions.setColumnOrder("c", "a", "before"));
    expect(ids()).toEqual(["c", "a", "b"]);
    act(() => internal()._insertColumn("a", "right"));
    expect(ids()).toEqual(["c", "a", "n0", "b"]);
  });

  it("does nothing on a read-only grid", () => {
    const { calls, internal } = mount({ readOnly: true });
    act(() => internal()._insertColumn("a", "right"));
    expect(calls.insert).toEqual([]);
  });
});

describe("columnActions.rename", () => {
  it.each([
    ["", 0],
    ["   ", 0],
    ["B", 0],
    [" Total ", 1],
  ])("title %j calls rename %i time(s)", (title, times) => {
    const { calls, internal } = mount();
    act(() => internal()._renameColumn("b", title));
    expect(calls.rename).toHaveLength(times);
    if (times) expect(calls.rename[0]).toEqual(["b", "Total"]);
  });

  it("opens and closes the inline editor through renamingColumnId", () => {
    const { store, internal } = mount();
    act(() => internal()._setRenamingColumn("b"));
    expect(store.getState().renamingColumnId).toBe("b");
    act(() => internal()._renameColumn("b", "Total"));
    expect(store.getState().renamingColumnId).toBeNull();
  });
});

describe("startColumnRename", () => {
  const renaming = (store: StoreApi<DataGridStoreState>) => store.getState().renamingColumnId;
  const start = (store: StoreApi<DataGridStoreState>, id: string) => act(() => store.getState().actions.startColumnRename(id));

  it("opens the rename of a column that shows", () => {
    const { store } = mount();
    start(store, "b");
    expect(renaming(store)).toBe("b");
  });

  it.each([false, true])("names a new column when insert calls it (StrictMode %s)", async (strict) => {
    const { store, internal } = mount({}, { strict, onInsert: (id, s) => s.getState().actions.startColumnRename(id) });
    await act(async () => internal()._insertColumn("a", "right"));
    expect(renaming(store)).toBe("n0");
  });

  it("waits through other column changes, then opens", async () => {
    const { store, setColumns } = mount();
    start(store, "late");
    await act(async () => setColumns((cs) => cs.slice(1)));
    expect(renaming(store)).toBeNull();
    await act(async () => setColumns((cs) => [...cs, col("late")]));
    expect(renaming(store)).toBe("late");
  });

  it("stops waiting when the grid unmounts", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, unmount } = mount();
    const timers = vi.getTimerCount();
    start(store, "late");
    expect(vi.getTimerCount()).toBe(timers + 1);
    unmount();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
    vi.useRealTimers();
  });

  it("stops waiting after 5 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, setColumns } = mount();
    start(store, "late");
    act(() => void vi.advanceTimersByTime(5000));
    await act(async () => setColumns((cs) => [...cs, col("late")]));
    expect(renaming(store)).toBeNull();
    vi.useRealTimers();
  });

  it("lets a newer call replace the one that waits", async () => {
    const { store, setColumns } = mount();
    start(store, "late");
    start(store, "b");
    await act(async () => setColumns((cs) => [...cs, col("late")]));
    expect(renaming(store)).toBe("b");
  });

  it("does nothing without the rename callback, on a read-only grid, and for a hidden column", () => {
    const without = mount({ columnActions: { insert: () => {} } });
    start(without.store, "b");
    expect(renaming(without.store)).toBeNull();
    const readOnly = mount({ readOnly: true });
    start(readOnly.store, "b");
    expect(renaming(readOnly.store)).toBeNull();
    const hidden = mount();
    act(() => hidden.store.getState().actions.setColumnHidden("b", true));
    start(hidden.store, "b");
    expect(renaming(hidden.store)).toBeNull();
  });
});

describe("columnActions.remove", () => {
  it("asks onBeforeDeleteColumns and skips remove on false", () => {
    const confirm = vi.fn(() => false);
    const { calls, internal } = mount({ onBeforeDeleteColumns: confirm });
    act(() => internal()._removeColumns(["b"]));
    expect(confirm).toHaveBeenCalledWith(["b"], expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(calls.remove).toEqual([]);
  });

  it("removes after a confirming promise settles", async () => {
    let resolve!: (ok: boolean) => void;
    const { calls, ids, internal, store } = mount({ onBeforeDeleteColumns: () => new Promise<boolean>((r) => (resolve = r)) });
    act(() => internal()._removeColumns(["b"]));
    expect(calls.remove).toEqual([]);
    expect(store.getState().gatesPending.has("onBeforeDeleteColumns")).toBe(true);
    await act(async () => resolve(true));
    expect(calls.remove).toEqual([[["b"]]]);
    expect(ids()).toEqual(["a", "c"]);
  });

  it("drops the sort and the filter of a removed column and reports the new sort once", async () => {
    const onSortStateChange = vi.fn();
    const onFilterStateChange = vi.fn();
    const sorts: SortSpec[] = [{ columnId: "b", direction: "asc" }, { columnId: "a", direction: "desc" }];
    const { store, internal } = mount({ defaultSortState: sorts, defaultFilterState: [{ columnId: "b", operator: "contains", value: "y" }], onSortStateChange, onFilterStateChange });
    act(() => internal()._removeColumns(["b"]));
    await act(async () => {});
    expect(store.getState().sortState).toEqual([{ columnId: "a", direction: "desc" }]);
    expect(store.getState().filterState).toEqual([]);
    expect(store.getState().viewIndex).toHaveLength(1);
    expect(onSortStateChange).toHaveBeenCalledTimes(1);
    expect(onFilterStateChange).toHaveBeenCalledTimes(1);
  });
});

describe("columnActions.move", () => {
  it("routes a column order change to move with the final index in columns", () => {
    const { calls, ids, store } = mount();
    act(() => void store.getState().actions.setColumnOrder("a", "c", "after"));
    expect(calls.move).toEqual([["a", 2]]);
    expect(ids()).toEqual(["b", "c", "a"]);
    expect(store.getState().columnOrder).toBeNull();
  });

  it.each([
    ["right", "c", "after", ["c", "a", "b", "d"]],
    ["to the end", "d", "after", ["c", "d", "a", "b"]],
  ] as const)("moves a group %s as one block", (_name, target, place, expected) => {
    const start = [col("a"), col("b"), col("c"), { ...col("b"), id: "d" }];
    const { calls, ids, store } = mount({ columnGroups: [{ id: "g", header: "G", children: ["a", "b"] }] }, { start });
    act(() => void store.getState().actions.setColumnOrder("g", target, place));
    expect(calls.move).toHaveLength(2);
    expect(store.getState().columns.map((c) => c.id)).toEqual(expected);
    expect(ids()).toEqual(expected);
  });

  it("moves a group to the left as one block", () => {
    const start = [{ ...col("b"), id: "d" }, col("c"), col("a"), col("b")];
    const { store } = mount({ columnGroups: [{ id: "g", header: "G", children: ["a", "b"] }] }, { start });
    act(() => void store.getState().actions.setColumnOrder("g", "d", "before"));
    expect(store.getState().columns.map((c) => c.id)).toEqual(["a", "b", "d", "c"]);
  });

  it("counts toIndex in columns, with pinned and hidden columns in it", () => {
    const start = [col("a"), { ...col("b"), pin: "start" as const }, { ...col("h"), hidden: true }, col("c")];
    const { calls, ids, store } = mount({}, { start });
    expect(ids()).toEqual(["b", "a", "c"]);
    act(() => void store.getState().actions.setColumnOrder("c", "a", "before"));
    expect(calls.move).toEqual([["c", 0]]);
    expect(ids()).toEqual(["b", "c", "a"]);
  });
});

describe("failures", () => {
  it("reports a rejection through onError with column-action-failed", async () => {
    const onError = vi.fn();
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    render(
      <DataGridProvider columns={[col("a")]} getRowId={(r: Row) => r.id} defaultData={rows} onError={onError} columnActions={{ rename: () => Promise.reject(new Error("no")) }}>
        <Probe />
      </DataGridProvider>,
    );
    act(() => getInternalActions(api!)._renameColumn("a", "Total"));
    await act(async () => {});
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "column-action-failed", columnId: "a" }));
  });
});

describe("without columnActions", () => {
  it("keeps the 2.2 sort of a column that leaves columns", () => {
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const sorts: SortSpec[] = [{ columnId: "b", direction: "asc" }];
    const { rerender } = render(
      <DataGridProvider columns={[col("a"), col("b")]} getRowId={(r: Row) => r.id} defaultData={rows} defaultSortState={sorts}>
        <Probe />
      </DataGridProvider>,
    );
    rerender(
      <DataGridProvider columns={[col("a")]} getRowId={(r: Row) => r.id} defaultData={rows} defaultSortState={sorts}>
        <Probe />
      </DataGridProvider>,
    );
    expect(api!.getState().sortState).toEqual(sorts);
  });
});
