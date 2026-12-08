import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";
import { viewIndexes } from "@/registry/default/blocks/data-grid/types";

type Row = { id: string; name: string };

const columns = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows = (ids = ["a", "b", "c"]): Row[] => ids.map((id) => ({ id, name: id.toUpperCase() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve));
const warnings = () => vi.spyOn(console, "warn").mockImplementation(() => {});
const reports = () => {
  const reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  return reportError;
};

function mount(overrides: Partial<InternalSyncProps> = {}) {
  const base = { data: rows(), columns, getRowId: (row: unknown) => (row as Row).id, ...overrides } as InternalSyncProps;
  const store = createDataGridStore(base);
  return {
    store,
    state: () => store.getState(),
    ids: () => store.getState().data.map((row) => (row as Row).id),
    sync: (next: Partial<InternalSyncProps>) => {
      getInternalActions(store)._syncConfig({ ...base, ...next });
      getInternalActions(store)._syncProps({ ...base, ...next });
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("validateRow async", () => {
  const edit = (m: ReturnType<typeof mount>, value: string, rowId = "a") => m.state().actions.updateCells([{ rowId, columnId: "name", value }], { source: "stream" });

  it("sync verdict still lands in the same commit", () => {
    const m = mount({ validateRow: () => ({ name: "bad" }) });
    edit(m, "x");
    expect(m.state().cellErrors.get("a:name")).toBe("bad");
  });

  it("an async verdict leaves the write alone and merges its errors on settle", async () => {
    const d = deferred<Record<string, string> | null>();
    const m = mount({ validateRow: () => d.promise });
    edit(m, "x");
    expect((m.state().data[0] as Row).name).toBe("x");
    expect(m.state().cellErrors.size).toBe(0);
    d.resolve({ name: "taken" });
    await settle();
    expect(m.state().cellErrors.get("a:name")).toBe("taken");
  });

  it("a null verdict clears the row's earlier async errors", async () => {
    const verdicts = [Promise.resolve({ name: "taken" }), Promise.resolve(null)];
    const m = mount({ validateRow: () => verdicts.shift()! });
    edit(m, "x");
    await settle();
    expect(m.state().cellErrors.size).toBe(1);
    edit(m, "y");
    await settle();
    expect(m.state().cellErrors.size).toBe(0);
  });

  it("a newer write to the same row supersedes a pending verdict", async () => {
    const first = deferred<Record<string, string> | null>();
    const second = deferred<Record<string, string> | null>();
    const queue = [first, second];
    const m = mount({ validateRow: () => queue.shift()!.promise });
    edit(m, "x");
    edit(m, "y");
    second.resolve(null);
    await settle();
    first.resolve({ name: "stale" });
    await settle();
    expect(m.state().cellErrors.size).toBe(0);
  });

  it("a rejection adds no error, keeps the write, and goes to reportError once per grid", async () => {
    const reportError = reports();
    const boom = new Error("boom");
    const m = mount({ validateRow: () => Promise.reject(boom) });
    edit(m, "x");
    edit(m, "y");
    await settle();
    expect((m.state().data[0] as Row).name).toBe("y");
    expect(m.state().cellErrors.size).toBe(0);
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("a throw adds no error, keeps the write, and goes to reportError once per grid", async () => {
    const reportError = reports();
    const boom = new Error("boom");
    const m = mount({ validateRow: () => { throw boom; } });
    edit(m, "x");
    edit(m, "y");
    expect((m.state().data[0] as Row).name).toBe("y");
    expect(m.state().cellErrors.size).toBe(0);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("drops the verdict when the row is gone, and keeps it when the consumer re-created the row", async () => {
    const gone = deferred<Record<string, string> | null>();
    const recreated = deferred<Record<string, string> | null>();
    const queue = [gone, recreated];
    const m = mount({ validateRow: () => queue.shift()!.promise });
    edit(m, "x", "a");
    edit(m, "y", "b");
    m.sync({ data: [{ id: "b", name: "fresh" }, { id: "c", name: "C" }] });
    gone.resolve({ name: "late" });
    recreated.resolve({ name: "kept" });
    await settle();
    expect(Array.from(m.state().cellErrors.keys())).toEqual(["b:name"]);
  });

  it("does not reorder the view when it settles under sortMode=\"server\"", async () => {
    const d = deferred<Record<string, string> | null>();
    const m = mount({ sortMode: "server", sortState: [{ columnId: "name", direction: "desc" }] as never, validateRow: () => d.promise });
    edit(m, "x");
    const before = m.state().viewIndex;
    d.resolve({ name: "bad" });
    await settle();
    expect(m.state().viewIndex).toBe(before);
    expect(m.ids()).toEqual(["a", "b", "c"]);
  });

  it("fires one onDataChange per gesture in controlled mode", async () => {
    const onDataChange = vi.fn();
    const m = mount({ onDataChange, validateRow: () => Promise.resolve({ name: "bad" }) });
    edit(m, "x");
    await settle();
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });
});

describe("onBeforeEditStart async", () => {
  it("a sync result opens the editor in the same tick", () => {
    const m = mount({ onBeforeEditStart: () => true });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    expect(m.state().editing?.rowId).toBe("a");
  });

  it("a sync false vetoes", () => {
    const m = mount({ onBeforeEditStart: () => false });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    expect(m.state().editing).toBeNull();
  });

  it("holds the editor until an async true settles, and keeps the initial text", async () => {
    const d = deferred<boolean>();
    const m = mount({ onBeforeEditStart: () => d.promise });
    m.state().actions.startEditingAt({ row: 1, col: 0 }, "z");
    expect(m.state().editing).toBeNull();
    d.resolve(true);
    await settle();
    expect(m.state().editing).toMatchObject({ rowId: "b", columnId: "name", initialText: "z" });
  });

  it("an async false or void keeps veto semantics", async () => {
    const results = [Promise.resolve(false), Promise.resolve(undefined)];
    const m = mount({ onBeforeEditStart: () => results.shift()! });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    await settle();
    expect(m.state().editing).toBeNull();
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    await settle();
    expect(m.state().editing?.rowId).toBe("a");
  });

  it("a newer request supersedes the pending promise: only the newest applies", async () => {
    const d = deferred<boolean>();
    const onBeforeEditStart = vi.fn(() => d.promise);
    const m = mount({ onBeforeEditStart });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    m.state().actions.startEditingAt({ row: 1, col: 0 });
    m.state().actions.startEditingAt({ row: 2, col: 0 });
    expect(onBeforeEditStart).toHaveBeenCalledTimes(3);
    d.resolve(true);
    await settle();
    expect(m.state().editing?.rowId).toBe("c");
  });

  it("a rejection cancels, goes to reportError, and leaves the gate usable", async () => {
    const reportError = reports();
    const down = new Error("down");
    const results = [Promise.reject(down), Promise.resolve(true)];
    const m = mount({ onBeforeEditStart: () => results.shift()! });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    await settle();
    expect(m.state().editing).toBeNull();
    expect(reportError.mock.calls).toEqual([[down]]);
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    await settle();
    expect(m.state().editing?.rowId).toBe("a");
  });

  it("drops a late result when the user moved on, the grid went readOnly, or the row is gone", async () => {
    const moved = deferred<boolean>();
    const m = mount({ onBeforeEditStart: () => moved.promise });
    m.state().actions.selectCellAt({ row: 0, col: 0 });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    m.state().actions.selectCellAt({ row: 2, col: 0 });
    moved.resolve(true);
    await settle();
    expect(m.state().editing).toBeNull();

    const ro = deferred<boolean>();
    const m2 = mount({ onBeforeEditStart: () => ro.promise });
    m2.state().actions.startEditingAt({ row: 0, col: 0 });
    m2.sync({ readOnly: true });
    ro.resolve(true);
    await settle();
    expect(m2.state().editing).toBeNull();

    const del = deferred<boolean>();
    const m3 = mount({ onBeforeEditStart: () => del.promise });
    m3.state().actions.startEditingAt({ row: 0, col: 0 });
    m3.sync({ data: rows(["b", "c"]) });
    del.resolve(true);
    await settle();
    expect(m3.state().editing).toBeNull();
  });

  it("opens on the cell's current view position after a reorder", async () => {
    const d = deferred<boolean>();
    const m = mount({ onBeforeEditStart: () => d.promise });
    m.state().actions.startEditingAt({ row: 0, col: 0 });
    m.sync({ data: rows(["c", "a", "b"]) });
    d.resolve(true);
    await settle();
    expect(m.state().editing).toMatchObject({ rowId: "a", coord: { row: 1, col: 0 } });
  });
});

describe("createRow async", () => {
  const create = (index: number): Row => ({ id: `new-${index}`, name: "N" });

  it("a sync factory inserts in the same tick", () => {
    const m = mount({ createRow: create });
    m.state().actions.insertRowsAt(0, 1, "below");
    expect(m.ids()).toEqual(["a", "new-1", "b", "c"]);
  });

  it("holds the insert until the promise settles, then writes once", async () => {
    const onDataChange = vi.fn();
    const d = deferred<Row>();
    const m = mount({ createRow: () => d.promise, onDataChange });
    m.state().actions.insertRowsAt(1, 1, "below");
    expect(m.ids()).toEqual(["a", "b", "c"]);
    d.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "b", "x", "c"]);
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });

  it("builds several rows with a mix of sync and async results", async () => {
    const m = mount({ createRow: (i) => (i % 2 === 0 ? Promise.resolve({ id: `p${i}`, name: "P" }) : { id: `s${i}`, name: "S" }) });
    m.state().actions.insertRowsAt(0, 3, "below");
    await settle();
    expect(m.ids()).toEqual(["a", "s1", "p2", "s3", "b", "c"]);
  });

  it("a new insert supersedes the pending one", async () => {
    warnings();
    const d = deferred<Row>();
    const createRow = vi.fn(() => d.promise);
    const m = mount({ createRow });
    m.state().actions.insertRowsAt(0, 1, "below");
    m.state().actions.insertRowsAt(0, 1, "below");
    m.state().actions.insertRowsAt(0, 1, "below");
    expect(createRow).toHaveBeenCalledTimes(3);
    d.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "x", "b", "c"]);
  });

  it("a rejection writes nothing, goes to reportError, and leaves the gate usable", async () => {
    const reportError = reports();
    const down = new Error("down");
    const results: Promise<Row>[] = [Promise.reject(down), Promise.resolve({ id: "x", name: "X" })];
    const m = mount({ createRow: () => results.shift()! });
    m.state().actions.insertRowsAt(0, 1, "below");
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
    expect(reportError.mock.calls).toEqual([[down]]);
    m.state().actions.insertRowsAt(0, 1, "below");
    await settle();
    expect(m.ids()).toEqual(["a", "x", "b", "c"]);
  });

  it("drops the result when a server hold starts while the factory is pending", async () => {
    const d = deferred<Row>();
    const m = mount({ createRow: () => d.promise });
    m.state().actions.insertRowsAt(0, 1, "below");
    m.sync({ serverHeld: true });
    d.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
  });

  it("drops the result when the grid went readOnly or the anchor row is gone, and follows a reorder", async () => {
    const ro = deferred<Row>();
    const m = mount({ createRow: () => ro.promise });
    m.state().actions.insertRowsAt(0, 1, "below");
    m.sync({ readOnly: true });
    ro.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);

    const gone = deferred<Row>();
    const m2 = mount({ createRow: () => gone.promise });
    m2.state().actions.insertRowsAt(1, 1, "below");
    m2.sync({ data: rows(["a", "c"]) });
    gone.resolve({ id: "x", name: "X" });
    await settle();
    expect(m2.ids()).toEqual(["a", "c"]);

    const moved = deferred<Row>();
    const m3 = mount({ createRow: () => moved.promise });
    m3.state().actions.insertRowsAt(0, 1, "below");
    m3.sync({ data: rows(["c", "b", "a"]) });
    moved.resolve({ id: "x", name: "X" });
    await settle();
    expect(m3.ids()).toEqual(["c", "b", "a", "x"]);
  });

  it("does not reorder rows locally under sortMode=\"server\"", async () => {
    const d = deferred<Row>();
    const m = mount({ sortMode: "server", sortState: [{ columnId: "name", direction: "desc" }] as never, createRow: () => d.promise });
    m.state().actions.insertRowsAt(0, 1, "below");
    d.resolve({ id: "x", name: "A" });
    await settle();
    expect(m.ids()).toEqual(["a", "x", "b", "c"]);
    expect(Array.from(m.state().viewIndex)).toEqual([0, 1, 2, 3]);
  });
});

describe("hostile rejections", () => {
  const hostile = () => Promise.reject(Object.create(null));

  it("a createRow rejection without a string form is cancelled and leaves no unhandled rejection", async () => {
    warnings();
    const m = mount({ createRow: hostile });
    m.state().actions.insertRowsAt(0, 1, "below");
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
  });

  it("a duplicateRow rejection without a string form is cancelled and goes to reportError", async () => {
    const reportError = reports();
    const m = mount({ duplicateRow: hostile });
    m.state().actions.duplicateRows(["a"]);
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
    expect(reportError).toHaveBeenCalledOnce();
  });
});

describe("app code faults go to reportError", () => {
  it("drops the delete when a server hold starts while onBeforeDeleteRows is pending", async () => {
    const d = deferred<boolean>();
    const m = mount({ onBeforeDeleteRows: () => d.promise });
    m.state().actions.deleteRowsAt(viewIndexes([0]));
    m.sync({ serverHeld: true });
    d.resolve(true);
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
  });

  it("an onBeforeDeleteRows throw or rejection cancels the delete and goes to reportError each time", async () => {
    const reportError = reports();
    const thrown = new Error("thrown");
    const rejected = new Error("rejected");
    const verdicts = [() => { throw thrown; }, () => Promise.reject(rejected)];
    const m = mount({ onBeforeDeleteRows: () => verdicts.shift()!() });
    m.state().actions.deleteRows(["a"]);
    m.state().actions.deleteRows(["a"]);
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
    expect(reportError.mock.calls).toEqual([[thrown], [rejected]]);
  });

  it("a getRowId throw in replaceRowIds skips those swaps and goes to reportError once per grid", async () => {
    const reportError = reports();
    const boom = new Error("boom");
    const m = mount({ getRowId: (row: unknown) => { const id = (row as Row).id; if (id.startsWith("bad")) throw boom; return id; } });
    m.state().actions.replaceRowIds([{ oldId: "a", row: { id: "bad1", name: "A" } }, { oldId: "b", row: { id: "bad2", name: "B" } }]);
    expect(m.ids()).toEqual(["a", "b", "c"]);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});

describe("duplicateRow async", () => {
  const duplicate = (row: unknown, index: number): Row => ({ id: `${(row as Row).id}-copy${index}`, name: (row as Row).name });

  it("a sync factory duplicates in the same tick, with the same arguments as before", () => {
    const duplicateRow = vi.fn(duplicate);
    const m = mount({ duplicateRow });
    m.state().actions.duplicateRowsAt(viewIndexes([0, 2]));
    expect(duplicateRow.mock.calls.map(([row, index]) => [(row as Row).id, index])).toEqual([["c", 4], ["a", 1]]);
    expect(m.ids()).toEqual(["a", "a-copy1", "b", "c", "c-copy4"]);
  });

  it("holds until every copy settles, then writes once", async () => {
    const onDataChange = vi.fn();
    const m = mount({ duplicateRow: (row) => Promise.resolve({ id: `${(row as Row).id}2`, name: (row as Row).name }), onDataChange });
    m.state().actions.duplicateRowsAt(viewIndexes([0, 1]));
    expect(m.ids()).toEqual(["a", "b", "c"]);
    await settle();
    expect(m.ids()).toEqual(["a", "a2", "b", "b2", "c"]);
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });

  it("a new request supersedes the pending one", async () => {
    warnings();
    const d = deferred<Row>();
    const duplicateRow = vi.fn(() => d.promise);
    const m = mount({ duplicateRow });
    m.state().actions.duplicateRowsAt(viewIndexes([0]));
    m.state().actions.duplicateRowsAt(viewIndexes([1]));
    m.state().actions.duplicateRowsAt(viewIndexes([2]));
    expect(duplicateRow).toHaveBeenCalledTimes(3);
    d.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c", "x"]);
  });

  it("a rejection writes nothing and leaves the gate usable", async () => {
    warnings();
    const results: Promise<Row>[] = [Promise.reject(new Error("down")), Promise.resolve({ id: "x", name: "X" })];
    const m = mount({ duplicateRow: () => results.shift()! });
    m.state().actions.duplicateRowsAt(viewIndexes([0]));
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
    m.state().actions.duplicateRowsAt(viewIndexes([0]));
    await settle();
    expect(m.ids()).toEqual(["a", "x", "b", "c"]);
  });

  it("drops the result when a server hold starts while the factory is pending", async () => {
    const d = deferred<Row>();
    const m = mount({ duplicateRow: () => d.promise });
    m.state().actions.duplicateRowsAt(viewIndexes([0]));
    m.sync({ serverHeld: true });
    d.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);
  });

  it("drops the result when readOnly, and skips a source row that is gone", async () => {
    const ro = deferred<Row>();
    const m = mount({ duplicateRow: () => ro.promise });
    m.state().actions.duplicateRowsAt(viewIndexes([0]));
    m.sync({ readOnly: true });
    ro.resolve({ id: "x", name: "X" });
    await settle();
    expect(m.ids()).toEqual(["a", "b", "c"]);

    const m2 = mount({ duplicateRow: (row) => Promise.resolve({ id: `${(row as Row).id}2`, name: (row as Row).name }) });
    m2.state().actions.duplicateRowsAt(viewIndexes([0, 1]));
    m2.sync({ data: rows(["b", "c"]) });
    await settle();
    expect(m2.ids()).toEqual(["b", "b2", "c"]);
  });
});
