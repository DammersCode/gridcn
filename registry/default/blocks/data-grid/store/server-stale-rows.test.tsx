import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef, FilterSpec, SortSpec } from "../data-grid";
import { DataGridProvider, useDataGridInternalActions, useDataGridRawStore, useDataGridViewStale } from "../store";

type Row = { id: string; name: string; price: number };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "price", header: "Price", accessorKey: "price" },
];

const seed = (): Row[] => [
  { id: "a", name: "Charlie", price: 30 },
  { id: "b", name: "Alice", price: 25 },
  { id: "c", name: "Bob", price: 40 },
];

type Props = {
  data: Row[];
  sortMode?: "client" | "server";
  filterMode?: "client" | "server";
  sortState?: SortSpec[];
  filterState?: FilterSpec[];
  searchText?: string;
};

function renderGrid(initial: Props) {
  let props = initial;
  const hook = renderHook(
    () => ({ actions: useDataGridInternalActions(), store: useDataGridRawStore(), viewStale: useDataGridViewStale() }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DataGridProvider
          columns={columns}
          getRowId={(r: Row) => r.id}
          {...props}
          onDataChange={(next) => {
            props = { ...props, data: next as Row[] };
          }}
        >
          {children}
        </DataGridProvider>
      ),
    },
  );
  return {
    ...hook,
    stale: () => [...hook.result.current.store.getState().staleRowIds].sort(),
    push: (patches: { rowId: string; columnId: string; value: unknown }[], options: Partial<Parameters<typeof hook.result.current.actions.updateCells>[1]> = {}) =>
      act(() => {
        hook.result.current.actions.updateCells(patches, { source: "stream", ...options });
      }),
    update: (next: Props) => {
      props = next;
      hook.rerender();
    },
  };
}

const sortByName: SortSpec[] = [{ columnId: "name", direction: "asc" }];

describe("stale rows under a server spec", () => {
  it("marks a pushed row on a server sort column and sets viewStale", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    expect(grid.stale()).toEqual(["a"]);
    expect(grid.result.current.viewStale).toBe(true);
  });

  it("leaves a row alone when the push touches a column the spec does not read", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "price", value: 31 }]);
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it("marks a row on a server filter column", () => {
    const grid = renderGrid({ data: seed(), filterMode: "server", filterState: [{ columnId: "price", operator: "gt", value: "10" }] });
    grid.push([{ rowId: "b", columnId: "price", value: 5 }, { rowId: "c", columnId: "name", value: "Bobby" }]);
    expect(grid.stale()).toEqual(["b"]);
  });

  it("marks any column while a server filter carries search text", () => {
    const grid = renderGrid({ data: seed(), filterMode: "server", searchText: "ali" });
    grid.push([{ rowId: "c", columnId: "name", value: "Bobby" }]);
    expect(grid.stale()).toEqual(["c"]);
  });

  it("ignores search text when the filter runs on the client", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName, searchText: "ali" });
    grid.push([{ rowId: "c", columnId: "price", value: 41 }]);
    expect(grid.stale()).toEqual([]);
  });

  it("keeps stale rows through an equal sort array while a phrase search is on", () => {
    const props = { data: seed(), sortMode: "server" as const, sortState: sortByName, searchText: "ali bob" };
    const grid = renderGrid(props);
    act(() => grid.result.current.store.getState().actions.setSearchText("ali bob", { byWord: false }));
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    expect(grid.stale()).toEqual(["a"]);
    grid.update({ ...props, data: grid.result.current.store.getState().data as Row[], sortState: [{ columnId: "name", direction: "asc" }] });
    expect(grid.stale()).toEqual(["a"]);
  });

  it("marks nothing without a server spec", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server" });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it('marks nothing for reorder "never"', () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }], { reorder: "never" });
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it("keeps the set identity when a push adds no new row id", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    const first = grid.result.current.store.getState().staleRowIds;
    grid.push([{ rowId: "a", columnId: "name", value: "Abe" }]);
    expect(grid.result.current.store.getState().staleRowIds).toBe(first);
  });

  it("does not reorder the view and writes the value in place", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const before = grid.result.current.store.getState().viewIndex;
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    const state = grid.result.current.store.getState();
    expect(state.viewIndex).toBe(before);
    expect((state.data as Row[])[0]!.name).toBe("Aaron");
  });
});

afterEach(() => vi.restoreAllMocks());

describe("reshape handler", () => {
  const withHandler = (grid: ReturnType<typeof renderGrid>) => {
    const reshape = vi.fn();
    grid.result.current.store.getState().dataWrite.reshape = reshape;
    return reshape;
  };

  it('immediate marks the row and asks for a reshape once per batch', () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }, { rowId: "b", columnId: "name", value: "Abe" }], { reorder: "immediate" });
    expect(grid.stale()).toEqual(["a", "b"]);
    expect(grid.result.current.viewStale).toBe(true);
    expect(reshape).toHaveBeenCalledTimes(1);
  });

  it('immediate asks again for a row that is stale already', () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }], { reorder: "immediate" });
    grid.push([{ rowId: "a", columnId: "name", value: "Abe" }], { reorder: "immediate" });
    expect(reshape).toHaveBeenCalledTimes(2);
  });

  it('immediate on a column the spec does not read asks for nothing', () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    grid.push([{ rowId: "a", columnId: "price", value: 31 }], { reorder: "immediate" });
    expect(reshape).not.toHaveBeenCalled();
    expect(grid.stale()).toEqual([]);
  });

  it('defer tells the handler about the stale row and never asks for an urgent reshape', () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    expect(reshape.mock.calls).toEqual([["stale"]]);
  });

  it('never and a column the spec does not read tell the handler nothing', () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }], { reorder: "never" });
    grid.push([{ rowId: "b", columnId: "price", value: 1 }]);
    expect(reshape).not.toHaveBeenCalled();
  });

  it('immediate without a handler marks the row and warns once', () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }], { reorder: "immediate" });
    grid.push([{ rowId: "b", columnId: "name", value: "Abe" }], { reorder: "immediate" });
    expect(grid.stale()).toEqual(["a", "b"]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("immediate"))).toHaveLength(1);
  });

  it("reconcileView without a handler clears the marks and keeps the order", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const before = grid.result.current.store.getState().viewIndex;
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    act(() => grid.result.current.actions.reconcileView());
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
    expect(grid.result.current.store.getState().viewIndex).toBe(before);
  });

  it("reconcileView with a handler calls it once and keeps the marks", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    reshape.mockClear();
    act(() => grid.result.current.actions.reconcileView());
    expect(reshape.mock.calls).toEqual([["urgent"]]);
    expect(grid.stale()).toEqual(["a"]);
    expect(grid.result.current.viewStale).toBe(true);
  });

  it("reconcileView does nothing while no row is stale", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    const reshape = withHandler(grid);
    act(() => grid.result.current.actions.reconcileView());
    expect(reshape).not.toHaveBeenCalled();
  });
});

describe("stale row prune", () => {
  const marked = () => {
    const data = seed();
    const grid = renderGrid({ data, sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    return { grid, data, pushed: grid.result.current.store.getState().data as Row[] };
  };

  it("unmarks a row that a foreign sync delivers as a new object", () => {
    const { grid, pushed } = marked();
    grid.update({ data: pushed.map((row) => ({ ...row })), sortMode: "server", sortState: sortByName });
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it("keeps the mark when the foreign sync delivers the same row object", () => {
    const { grid, pushed } = marked();
    const next = pushed.slice();
    next[1] = { ...next[1]!, price: 26 };
    grid.update({ data: next, sortMode: "server", sortState: sortByName });
    expect(grid.stale()).toEqual(["a"]);
    expect(grid.result.current.viewStale).toBe(true);
  });

  it("keeps the mark when the row object moves to another index", () => {
    const { grid, pushed } = marked();
    grid.update({ data: [pushed[1]!, pushed[0]!, pushed[2]!], sortMode: "server", sortState: sortByName });
    expect(grid.stale()).toEqual(["a"]);
  });

  it("unmarks a row that leaves the data", () => {
    const { grid, pushed } = marked();
    grid.update({ data: pushed.slice(1), sortMode: "server", sortState: sortByName });
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it("keeps the other marks when one row leaves", () => {
    const { grid, pushed } = marked();
    grid.push([{ rowId: "c", columnId: "name", value: "Carl" }]);
    const now = grid.result.current.store.getState().data as Row[];
    expect(pushed).not.toBe(now);
    grid.update({ data: now.filter((row) => row.id !== "a"), sortMode: "server", sortState: sortByName });
    expect(grid.stale()).toEqual(["c"]);
  });

  it("clears every mark when the sort changes", () => {
    const { grid, pushed } = marked();
    grid.update({ data: pushed, sortMode: "server", sortState: [{ columnId: "price", direction: "desc" }] });
    expect(grid.stale()).toEqual([]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it("clears every mark when the search text changes", () => {
    const grid = renderGrid({ data: seed(), filterMode: "server", searchText: "a" });
    grid.push([{ rowId: "c", columnId: "name", value: "Bobby" }]);
    expect(grid.stale()).toEqual(["c"]);
    grid.update({ data: grid.result.current.store.getState().data as Row[], filterMode: "server", searchText: "b" });
    expect(grid.stale()).toEqual([]);
  });

  it("keeps the marks across a render with an equal spec", () => {
    const { grid, pushed } = marked();
    grid.update({ data: pushed, sortMode: "server", sortState: [{ columnId: "name", direction: "asc" }] });
    expect(grid.stale()).toEqual(["a"]);
  });

  it("clears the marks when the grid sorts itself in uncontrolled state", () => {
    const grid = renderGrid({ data: seed(), sortMode: "server" });
    act(() => grid.result.current.actions.setSortState(sortByName));
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    expect(grid.stale()).toEqual(["a"]);
    act(() => grid.result.current.actions.setSortState([{ columnId: "price", direction: "asc" }]));
    expect(grid.stale()).toEqual([]);
  });
});

describe("stale marks follow the grid's own writes", () => {
  const foreignSync = (grid: ReturnType<typeof renderGrid>) => {
    const data = grid.result.current.store.getState().data as Row[];
    const next = data.slice();
    next[next.length - 1] = { ...next[next.length - 1]! };
    grid.update({ data: next, sortMode: "server", sortState: sortByName });
  };
  const marked = () => {
    const grid = renderGrid({ data: seed(), sortMode: "server", sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    return grid;
  };

  it("keeps the mark after the user edits another column of the row", () => {
    const grid = marked();
    act(() => grid.result.current.actions.commitCellValue({ rowId: "a", columnId: "price" }, 77));
    foreignSync(grid);
    expect(grid.stale()).toEqual(["a"]);
    expect(grid.result.current.viewStale).toBe(true);
  });

  it("keeps the mark after an app commitChange updates the row", () => {
    const grid = marked();
    const row = (grid.result.current.store.getState().data as Row[])[0]!;
    act(() => grid.result.current.actions.commitChange({ source: "app", ops: [{ type: "update", rowId: "a", row: { ...row, price: 5 }, prev: row }] }));
    foreignSync(grid);
    expect(grid.stale()).toEqual(["a"]);
  });

  it("keeps the mark after a commitChange that updates the row and inserts another", () => {
    const grid = marked();
    const row = (grid.result.current.store.getState().data as Row[])[0]!;
    act(() =>
      grid.result.current.actions.commitChange({
        source: "app",
        ops: [
          { type: "update", rowId: "a", row: { ...row, price: 5 }, prev: row },
          { type: "insert", rowId: "z", row: { id: "z", name: "Zed", price: 1 }, index: 3 },
        ],
      }),
    );
    expect(grid.stale()).toEqual(["a"]);
    foreignSync(grid);
    expect(grid.stale()).toEqual(["a"]);
  });

  it("keeps the mark when the user deletes another row", () => {
    const grid = marked();
    act(() => grid.result.current.actions.deleteRows(["c"]));
    foreignSync(grid);
    expect(grid.stale()).toEqual(["a"]);
    expect(grid.result.current.viewStale).toBe(true);
  });
});

describe("client modes keep their reorder contract", () => {
  it('defer flips viewStale on a sort column and marks no row', () => {
    const grid = renderGrid({ data: seed(), sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }]);
    expect(grid.result.current.viewStale).toBe(true);
    expect(grid.stale()).toEqual([]);
  });

  it('immediate re-places the row and leaves the view fresh', () => {
    const grid = renderGrid({ data: seed(), sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }], { reorder: "immediate" });
    expect(grid.result.current.store.getState().viewIndex).toEqual([0, 1, 2]);
    expect(grid.result.current.viewStale).toBe(false);
  });

  it('never leaves the view fresh', () => {
    const grid = renderGrid({ data: seed(), sortState: sortByName });
    grid.push([{ rowId: "a", columnId: "name", value: "Aaron" }], { reorder: "never" });
    expect(grid.result.current.viewStale).toBe(false);
  });
});
