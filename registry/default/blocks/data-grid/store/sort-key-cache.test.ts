import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { MAX_SORT_KEY_COLUMNS, sortKeyColumnCount } from "./sort-key-cache";
import type { InternalSyncProps } from "./types";
import type { SortSpec } from "../types";
import { bestMs } from "../test/perf-budget.test-helper";

afterEach(() => vi.unstubAllEnvs());

type Row = { id: string; n: number | null; t: string | null; u: unknown; a: number; b: number; c: number; d: number };
const columns = [
  { id: "n", header: "N", accessorKey: "n", type: "number" },
  { id: "t", header: "T", accessorKey: "t", type: "text" },
  { id: "u", header: "U", accessorKey: "u" },
  ...["a", "b", "c", "d"].map((id) => ({ id, header: id, accessorKey: id, type: "number" })),
];
const WORDS = ["pear", "Apple", "fig", "apple", "Österreich", "item 10", "item 9"];
/** Above the keyed sort's minimum row count. */
const COUNT = 600;

function rowsOf(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    n: i % 11 === 0 ? null : i % 13 === 0 ? Number.NaN : ((i * 37) % 50) - 25.5,
    t: i % 7 === 0 ? null : i % 9 === 0 ? "" : (WORDS[(i * 5) % WORDS.length] ?? ""),
    u: i % 5 === 0 ? null : (i * 3) % 17,
    a: i % 3,
    b: i % 4,
    c: i % 5,
    d: i % 6,
  }));
}

function mount(data: Row[], extra: Record<string, unknown> = {}) {
  const base = { defaultData: data, columns, getRowId: (r: unknown) => (r as Row).id, ...extra } as unknown as InternalSyncProps; // the test rows are erased at the store boundary
  const store = createDataGridStore(base);
  const internal = getInternalActions(store);
  internal._syncConfig(base);
  internal._syncProps(base);
  internal._armWrites();
  return { store, internal };
}

const sortedView = (data: Row[], sorts: SortSpec[], prior: SortSpec[][] = []): number[] => {
  const { store } = mount(data);
  for (const step of prior) store.getState().actions.setSortState(step);
  store.getState().actions.setSortState(sorts);
  return [...store.getState().viewIndex];
};

describe("kept sort keys", () => {
  it.each(["n", "t", "u"])("order column %s after a direction change, a filter and a second key like a first sort does", (columnId) => {
    const data = rowsOf(COUNT);
    const asc: SortSpec[] = [{ columnId, direction: "asc" }];
    const desc: SortSpec[] = [{ columnId, direction: "desc" }];
    const two: SortSpec[] = [{ columnId: "a", direction: "desc" }, { columnId, direction: "desc" }];
    expect(sortedView(data, desc, [asc])).toEqual(sortedView(data, desc));
    expect(sortedView(data, asc, [desc])).toEqual(sortedView(data, asc));
    expect(sortedView(data, two, [asc, [{ columnId: "a", direction: "asc" }]])).toEqual(sortedView(data, two));

    const { store } = mount(data);
    store.getState().actions.setSortState(asc);
    store.getState().actions.setFilterState([{ columnId: "b", operator: "equals", value: "2" }]);
    store.getState().actions.setSortState(desc);
    const fresh = mount(data).store;
    fresh.getState().actions.setFilterState([{ columnId: "b", operator: "equals", value: "2" }]);
    fresh.getState().actions.setSortState(desc);
    expect(store.getState().viewIndex).toEqual(fresh.getState().viewIndex);
    expect(store.getState().viewIndex).toHaveLength(COUNT / 4);
  });

  it.each(["n", "t"])("put the largest value of column %s first and the empty cell last after a change to descending", (columnId) => {
    // the numbers differ only in the low half of their bits
    const data = rowsOf(COUNT).map((row, i) => ({ ...row, n: i === 301 ? null : 1 + i * 1e-9, t: i === 301 ? null : `w${String(i).padStart(4, "0")}` }));
    const { store } = mount(data);
    store.getState().actions.setSortState([{ columnId, direction: "asc" }]);
    expect(store.getState().viewIndex.slice(0, 2)).toEqual([0, 1]);
    store.getState().actions.setSortState([{ columnId, direction: "desc" }]);
    const view = store.getState().viewIndex;
    expect(view.slice(0, 3)).toEqual([599, 598, 597]);
    expect(view[COUNT - 1]).toBe(301);
  });

  it("follow an edit of a sorted cell", () => {
    const data = rowsOf(COUNT).map((row, i) => ({ ...row, n: i }));
    const { store } = mount(data);
    store.getState().actions.setSortState([{ columnId: "n", direction: "asc" }]);
    store.getState().actions.updateCells([{ rowId: "r5", columnId: "n", value: 5000 }], { source: "stream" });
    store.getState().actions.setSortState([{ columnId: "n", direction: "desc" }]);
    expect(store.getState().viewIndex.slice(0, 2)).toEqual([5, 599]);
  });

  it(`hold at most ${MAX_SORT_KEY_COLUMNS} columns, none in server sort mode, and none after unmount`, () => {
    const { store, internal } = mount(rowsOf(COUNT));
    const { dataWrite: scope, data } = store.getState();
    for (const columnId of ["n", "t", "a", "b", "c", "d"]) store.getState().actions.setSortState([{ columnId, direction: "asc" }]);
    expect(sortKeyColumnCount(scope, data)).toBe(MAX_SORT_KEY_COLUMNS);
    internal._disposeWrites();
    expect(sortKeyColumnCount(scope, data)).toBe(0);

    const server = mount(rowsOf(COUNT), { sortMode: "server" }).store;
    server.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]);
    expect(sortKeyColumnCount(server.getState().dataWrite, server.getState().data)).toBe(0);
  });

  it("make a direction change of 100k distinct texts at least 3x faster than the first sort of the same run", () => {
    vi.stubEnv("NODE_ENV", "production"); // the dev check rebuilds kept keys on purpose
    const data = rowsOf(100_000).map((row, i) => ({ ...row, t: `item-${(i * 7919) % 100_003}` }));
    const dirs = ["asc", "desc"] as const;
    const first = bestMs(() => mount(data.slice()).store.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]), 3);
    const { store } = mount(data);
    store.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]);
    let turn = 0;
    const change = bestMs(() => store.getState().actions.setSortState([{ columnId: "t", direction: dirs[++turn % 2] ?? "asc" }]), 5);
    expect(first / change).toBeGreaterThan(3);
  });
});

describe("kept sort keys in development", () => {
  afterEach(() => vi.restoreAllMocks());

  const inPlace = (columnId: "n" | "t", env?: string) => {
    if (env) vi.stubEnv("NODE_ENV", env);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store } = mount(rowsOf(COUNT));
    const { actions } = store.getState();
    actions.setSortState([{ columnId, direction: "asc" }]);
    const row = store.getState().data[3] as Record<string, unknown>;
    row[columnId] = columnId === "n" ? -1_000 : "!";
    actions.setSortState([{ columnId, direction: "desc" }]);
    actions.setSortState([{ columnId, direction: "asc" }]);
    return { warn, view: [...store.getState().viewIndex] };
  };

  it.each(["n", "t"] as const)("warn once when a row of column %s changes in place, and keep the production order", (columnId) => {
    const dev = inPlace(columnId);
    const stale = dev.warn.mock.calls.filter(([text]) => String(text).includes(`Rows of column "${columnId}" changed without a new`));
    expect(stale).toHaveLength(1);
    vi.restoreAllMocks();
    expect(dev.view).toEqual(inPlace(columnId, "production").view);
  });

  it("stay silent in production", () => {
    const { warn } = inPlace("t", "production");
    expect(warn).not.toHaveBeenCalled();
  });

  it("stay silent for writes through the grid and for a new data array", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store } = mount(rowsOf(COUNT));
    const { actions } = store.getState();
    actions.setSortState([{ columnId: "n", direction: "asc" }]);
    actions.updateCells([{ rowId: "r3", columnId: "n", value: -1_000 }], { source: "edit" });
    actions.setSortState([{ columnId: "n", direction: "desc" }]);
    actions.setSortState([{ columnId: "t", direction: "asc" }]);
    actions.setSortState([{ columnId: "t", direction: "desc" }]);
    expect(warn.mock.calls.filter(([text]) => String(text).includes("changed without a new"))).toEqual([]);
  });
});
