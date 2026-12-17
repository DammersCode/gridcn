import { describe, expect, it } from "vitest";
import type { ColumnDef, DataChange } from "../types";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import { invertChange } from "../interaction/history";
import { pasteText } from "./use-grid-clipboard";
import { textCellType } from "../cell-types/text";

type Row = { id: string; a: string; b: string };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
];
const rows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, a: `a${i}`, b: `b${i}` }));

function setup(extra: Partial<InternalSyncProps> = {}, data = rows(3)) {
  const changes: DataChange<Row>[] = [];
  const created: { index: number; source: string }[] = [];
  const store = createDataGridStore({
    data,
    columns,
    getRowId: (r: Row) => r.id,
    createRow: (index: number, ctx: { source?: string }) => (created.push({ index, source: ctx.source ?? "" }), { id: `n${index}`, a: "", b: "" }),
    onDataChange: (_next: readonly Row[], change: DataChange<Row>) => changes.push(change),
    ...extra,
  } as unknown as InternalSyncProps);
  return { store, changes, created };
}

describe("paste past the last row", () => {
  it("adds rows through createRow and commits one paste change with insert and update ops", () => {
    const { store, changes, created } = setup();
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\t1\ny\t2\nz\t3", undefined, store);
    const s = store.getState();
    expect(s.data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "x", "y", "z"]);
    expect((s.data[4] as Row).b).toBe("3");
    expect(created).toEqual([{ index: 3, source: "paste" }, { index: 4, source: "paste" }]);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.source).toBe("paste");
    expect(changes[0]!.ops.map((op) => op.type)).toEqual(["insert", "insert", "update"]);
  });

  it("turns a full last page with a paste into the spare row, so the next paste overwrites no older row", () => {
    const pages: number[] = [];
    const { store } = setup({ spareRow: true, defaultPageSize: 3, onPageChange: (page: number) => pages.push(page) });
    store.getState().actions.selectCellAt({ col: 0, row: 3 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    expect(pages).toEqual([2]);
    expect(store.getState()).toMatchObject({ page: 2, activeCell: { row: 0, col: 0 } });
    expect(store.getState().selection.current?.range).toMatchObject({ x: 0, y: 0, width: 1, height: 2 });
    pasteText(store.getState(), store.getState().actions, "v\nw", undefined, store);
    expect(store.getState().data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "a2", "v", "w"]);
  });

  it("selects inside the page after a paste into the spare row that is taller than a page", () => {
    const { store } = setup({ spareRow: true, defaultPageSize: 3 });
    store.getState().actions.selectCellAt({ col: 0, row: 3 });
    pasteText(store.getState(), store.getState().actions, "p\nq\nr\ns\nt", undefined, store);
    const s = store.getState();
    expect(s.data).toHaveLength(8);
    expect(s).toMatchObject({ page: 2, activeCell: { row: 0, col: 0 } });
    expect(s.selection.current?.range).toEqual({ x: 0, y: 0, width: 1, height: 3 });
  });

  it("undoes the whole paste from the inverted change", () => {
    const { store, changes } = setup();
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    store.getState().actions.commitChange(invertChange(changes[0]!));
    expect(store.getState().data).toEqual(rows(3));
  });

  it("selects the pasted block", () => {
    const { store } = setup();
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny\nz", undefined, store);
    expect(store.getState().selection.current?.range).toMatchObject({ x: 0, y: 2, width: 1, height: 3 });
  });

  it("keeps the old truncation without createRow", () => {
    const { store } = setup({ createRow: undefined });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny\nz", undefined, store);
    expect(store.getState().data).toHaveLength(3);
  });

  it("keeps the old truncation when enablePasteNewRows is false", () => {
    const { store } = setup({ enablePasteNewRows: false });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny\nz", undefined, store);
    expect(store.getState().data).toHaveLength(3);
  });

  it("keeps the old truncation under a sort", () => {
    const { store } = setup({ sortState: [{ columnId: "a", direction: "asc" }] });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny\nz", undefined, store);
    expect(store.getState().data).toHaveLength(3);
  });

  it("waits for an async createRow and still commits one change", async () => {
    const changes: DataChange<Row>[] = [];
    const { store } = setup({
      createRow: (index: number) => Promise.resolve({ id: `n${index}`, a: "", b: "" }),
      onDataChange: (_n: readonly Row[], c: DataChange<Row>) => changes.push(c),
    } as Partial<InternalSyncProps>);
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "x", "y"]);
    expect(changes).toHaveLength(1);
  });

  it("does not add rows when the paste fits", () => {
    const { store, created } = setup();
    store.getState().actions.selectCellAt({ col: 0, row: 1 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    expect(created).toEqual([]);
    expect(store.getState().data).toHaveLength(3);
  });

  it("does nothing when createRow throws", () => {
    const { store, changes } = setup({ createRow: () => { throw new Error("no"); } });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    expect(store.getState().data).toHaveLength(3);
    expect(changes).toHaveLength(0);
  });

  it("does nothing when createRow rejects", async () => {
    const { store, changes } = setup({ createRow: () => Promise.reject(new Error("no")) });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().data).toHaveLength(3);
    expect(changes).toHaveLength(0);
  });

  it("drops the paste when the grid turns read-only while createRow is pending", async () => {
    const { store, changes } = setup({ createRow: (index: number) => Promise.resolve({ id: `n${index}`, a: "", b: "" }) });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    store.setState({ readOnly: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().data).toHaveLength(3);
    expect(changes).toHaveLength(0);
  });

  it("drops the paste when a row arrives while createRow is pending", async () => {
    const { store, changes } = setup({ createRow: (index: number) => Promise.resolve({ id: `n${index}`, a: "", b: "" }) });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny\nz", undefined, store);
    store.setState({ data: [...store.getState().data, { id: "late", a: "", b: "" }] });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().data).toHaveLength(4);
    expect(changes).toHaveLength(0);
  });

  it("adds the rows once and calls the column hook once when the hook is async", async () => {
    const calls: string[] = [];
    const asyncColumns: readonly ColumnDef<Row, unknown>[] = [{ ...columns[0]!, type: "async" }, columns[1]!];
    const asyncType = { ...textCellType, fromText: async (text: string) => (calls.push(text), text) };
    const { store, changes, created } = setup({ columns: asyncColumns, cellTypes: { text: textCellType, async: asyncType } } as unknown as Partial<InternalSyncProps>);
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "x", "y"]);
    expect(created).toHaveLength(1);
    expect(calls).toEqual(["x", "y"]);
    expect(changes).toHaveLength(1);
  });

  const later = () => new Promise((r) => setTimeout(r, 0));
  const asyncText = (calls: string[]) => ({ ...textCellType, fromText: async (text: string) => (calls.push(text), text) });
  const gatedSchema = (gate: Promise<void>) => ({ "~standard": { version: 1, vendor: "test", validate: async (value: unknown) => (await gate, { value }) } });

  it("still pastes when the selection grows while an async hook is pending", async () => {
    const { store, changes } = setup({ columns: [{ ...columns[0]!, type: "async" }, columns[1]!], cellTypes: { text: textCellType, async: asyncText([]) } } as unknown as Partial<InternalSyncProps>);
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    store.getState().actions.extendToAt({ col: 0, row: 1 });
    await later();
    expect(store.getState().data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "x", "y"]);
    expect(changes).toHaveLength(1);
  });

  it("still pastes when the selection grows while createRow is pending", async () => {
    const { store, changes } = setup({ createRow: (index: number) => Promise.resolve({ id: `n${index}`, a: "", b: "" }) });
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    store.getState().actions.extendToAt({ col: 0, row: 1 });
    await later();
    expect(store.getState().data).toHaveLength(4);
    expect(changes).toHaveLength(1);
  });

  it("adds the rows when an async schema validates the paste", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const { store, changes } = setup({ columns: [{ ...columns[0]!, validate: gatedSchema(gate) as never }, columns[1]!] } as Partial<InternalSyncProps>);
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    open();
    await later();
    expect(store.getState().data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "x", "y"]);
    expect(changes).toHaveLength(1);
  });

  it("drops the paste when a row arrives while an async schema runs", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const { store, changes } = setup({ columns: [{ ...columns[0]!, validate: gatedSchema(gate) as never }, columns[1]!] } as Partial<InternalSyncProps>);
    store.getState().actions.selectCellAt({ col: 0, row: 2 });
    pasteText(store.getState(), store.getState().actions, "x\ny", undefined, store);
    store.setState({ data: [...store.getState().data, { id: "late", a: "", b: "" }] });
    open();
    await later();
    expect(store.getState().data).toHaveLength(4);
    expect(changes).toHaveLength(0);
  });
});

describe("paste into the spare row", () => {
  it("adds the rows through createRow without enablePasteNewRows, as one change", () => {
    const { store, changes, created } = setup({ spareRow: true, enablePasteNewRows: false });
    store.getState().actions.selectCellAt({ col: 0, row: 3 });
    pasteText(store.getState(), store.getState().actions, "x\t1\ny\t2", undefined, store);
    const s = store.getState();
    expect(s.data.map((r) => (r as Row).a)).toEqual(["a0", "a1", "a2", "x", "y"]);
    expect(created).toEqual([{ index: 3, source: "paste" }, { index: 4, source: "paste" }]);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.ops.map((op) => op.type)).toEqual(["insert", "insert"]);
  });

  it("follows the spare row and its column when a row and a column arrive during processPaste", async () => {
    let answer: (cells: string[][]) => void = () => {};
    const { store } = setup({ spareRow: true, processPaste: () => new Promise<string[][]>((resolve) => (answer = resolve)) });
    store.getState().actions.selectCellAt({ col: 1, row: 3 });
    pasteText(store.getState(), store.getState().actions, "x", undefined, store);
    store.getState().actions.insertRowsAt(2, 1, "below");
    store.getState().actions.setColumnOrder("b", "a", "before");
    answer([["x"]]);
    await Promise.resolve();
    await Promise.resolve();
    const data = store.getState().data as Row[];
    expect(data).toHaveLength(5);
    expect(data[3]).toMatchObject({ a: "", b: "" });
    expect(data[4]).toMatchObject({ a: "", b: "x" });
  });

  it("keeps the new rows last under a sort and a filter until the view changes", () => {
    const { store } = setup({ spareRow: true, sortState: [{ columnId: "a", direction: "desc" }], filterState: [{ columnId: "a", operator: "contains", value: "a" }] });
    store.getState().actions.selectCellAt({ col: 0, row: 3 });
    pasteText(store.getState(), store.getState().actions, "b9\nb8", undefined, store);
    const s = store.getState();
    expect(s.viewIndex.map((i) => (s.data[i] as Row).a)).toEqual(["a2", "a1", "a0", "b9", "b8"]);
    expect(s.viewStale).toBe(true);
    expect(s.selection.current?.range).toMatchObject({ x: 0, y: 3, width: 1, height: 2 });
  });
});
