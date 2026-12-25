import { act, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { getInternalActions } from "./internal-actions";
import { pasteText } from "../clipboard/use-grid-clipboard";

type Row = { id: string } & Record<string, string>;
type Col = ColumnDef<Row, unknown>;
const col = (id: string, extra: Partial<Col> = {}): Col => ({ id, header: id, accessorKey: id, ...extra });
const row = (id: string): Row => ({ id, a: `a-${id}`, b: `b-${id}` });

type Extra = Partial<Pick<DataGridSyncProps<Row>, "onBeforeEditStart" | "enablePasteNewRows" | "sortState" | "pageSize" | "page" | "gateTimeoutMs" | "spareColumn" | "createRow" | "readOnly" | "onError" | "spareRow" | "columns" | "defaultFilterState">>;

/** An app whose `insert` answers only when the test says so. */
function mount({ rows = [row("r0"), row("r1")], extra = {}, define = (id: string) => col(id), sync = false, byIndex = false }: { rows?: Row[]; extra?: Extra; define?: (id: string) => Col; sync?: boolean; byIndex?: boolean } = {}) {
  const pending: { count: number; add: () => void }[] = [];
  let store!: StoreApi<DataGridStoreState>;
  let setData!: (next: (rows: readonly Row[]) => readonly Row[]) => void;
  let setColumns!: (next: (columns: Col[]) => Col[]) => void;
  let setExtra!: (next: Extra) => void;
  let columnSeq = 0;
  let rowSeq = 0;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  function App() {
    const [data, writeData] = useState<readonly Row[]>(rows);
    const [columns, writeColumns] = useState<Col[]>([col("a"), col("b")]);
    const [more, writeExtra] = useState(extra);
    setData = writeData;
    setColumns = writeColumns;
    setExtra = writeExtra;
    return (
      <DataGridProvider<Row>
        data={data}
        columns={columns}
        getRowId={(item) => item.id}
        spareRow="grow"
        spareColumn="grow"
        createRow={() => ({ id: `new${rowSeq++}` })}
        columnActions={{
          insert: ({ index, count, side, anchorColumnId }) => {
            const added = Array.from({ length: count }, () => define(`${side}${columnSeq++}`));
            const placeOf = (prev: Col[]) => (byIndex ? index : prev.findIndex(({ id }) => id === anchorColumnId) + (side === "right" ? 1 : 0));
            const add = () => writeColumns((prev) => prev.toSpliced(placeOf(prev), 0, ...added));
            if (sync) return add();
            return new Promise<void>((resolve) => pending.push({ count, add: () => (add(), resolve()) }));
          },
        }}
        onDataChange={(next) => writeData(next)}
        {...more}
      >
        <Probe />
      </DataGridProvider>
    );
  }
  const { unmount } = render(<App />);
  const get = () => store.getState();
  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  };
  return {
    get,
    store,
    pending,
    settle,
    unmount,
    internal: () => getInternalActions(store),
    answer: async () => {
      await act(async () => pending.shift()?.add());
      await settle();
    },
    type: (at: { row: number; col: number }, text: string) => {
      act(() => get().actions.startEditingAt(at, text));
      act(() => getInternalActions(store)._commitBlankEdit(text));
    },
    paste: (at: { row: number; col: number }, text: string) => {
      act(() => get().actions.selectCellAt(at));
      act(() => void pasteText(get(), get().actions, text, undefined, store));
    },
    setData: (next: (rows: readonly Row[]) => readonly Row[]) => act(() => setData(next)),
    setColumns: (next: (columns: Col[]) => Col[]) => act(() => setColumns(next)),
    setExtra: (next: Extra) => act(() => setExtra(next)),
    /** Every value outside the two first columns, by row id and column id. */
    extras: () => get().data.flatMap((item) => Object.entries(item as Row).filter(([key]) => !["id", "a", "b"].includes(key)).map(([key, value]) => `${(item as Row).id}.${key}=${value}`)).sort(),
    ids: () => get().visibleColumns.map((column) => column.id),
  };
}

describe("a text that waits for its column", () => {
  it.each([
    ["a row arrives above it", (grid: ReturnType<typeof mount>) => grid.setData((prev) => [row("early"), ...prev])],
    ["a sort moves its row", (grid: ReturnType<typeof mount>) => grid.setExtra({ sortState: [{ columnId: "a", direction: "desc" }] })],
    ["a page change hides its row", (grid: ReturnType<typeof mount>) => grid.setExtra({ pageSize: 1 })],
  ])("lands on its own row when %s", async (_name, change) => {
    const grid = mount();
    grid.type({ row: 1, col: 2 }, "x");
    await grid.settle();
    change(grid);
    await grid.answer();
    expect(grid.extras()).toEqual(["r1.right0=x"]);
  });

  it("writes nowhere when its row is deleted", async () => {
    const grid = mount();
    grid.type({ row: 1, col: 2 }, "x");
    await grid.settle();
    grid.setData((prev) => prev.filter((item) => item.id !== "r1"));
    await grid.answer();
    expect([grid.extras(), grid.get().blankWrites]).toEqual([[], []]);
  });

  it("in a blank row never lands on a row that arrives there", async () => {
    const grid = mount();
    grid.type({ row: 2, col: 2 }, "x");
    await grid.settle();
    grid.setData((prev) => [...prev, row("other")]);
    await grid.answer();
    expect(grid.extras()).toEqual(["new0.right0=x"]);
  });

  it("never lands in a column that a menu insert adds meanwhile", async () => {
    const grid = mount();
    act(() => grid.internal()._insertColumn("a", "left"));
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    await grid.answer();
    await grid.answer();
    expect([grid.ids(), grid.extras()]).toEqual([["left0", "a", "b", "right1"], ["r0.right1=x"]]);
  });

  it.each([false, true])("never lands in a column that someone else adds at the same time (the app inserts by index: %s)", async (byIndex) => {
    const grid = mount({ byIndex });
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    grid.setColumns((prev) => [col("theirs"), ...prev]);
    await grid.answer();
    expect([grid.extras(), grid.ids().includes("theirs")]).toEqual([["r0.right0=x"], true]);
  });

  it("asks for a gap once when two texts wait for it", async () => {
    const grid = mount();
    grid.type({ row: 0, col: 4 }, "far");
    grid.type({ row: 1, col: 3 }, "near");
    await grid.settle();
    expect(grid.pending.map(({ count }) => count)).toEqual([3]);
    await grid.answer();
    expect([grid.pending.length, grid.extras()]).toEqual([0, ["r0.right2=far", "r1.right1=near"]]);
  });

  it("shares its row with a text typed into a real column of the same blank row", async () => {
    const grid = mount();
    grid.type({ row: 3, col: 2 }, "x");
    await grid.settle();
    act(() => grid.get().actions.startEditingAt({ row: 3, col: 0 }, "y"));
    act(() => grid.get().actions.commitEditing("y"));
    await grid.answer();
    expect([grid.get().data.length, (grid.get().data[3] as Row)["a"], grid.extras()]).toEqual([4, "y", ["new1.right0=x"]]);
  });

  it("calls createRow once per row, also when rows arrive while it answers", async () => {
    const waits: (() => void)[] = [];
    let made = 0;
    const createRow = vi.fn(() => new Promise<Row>((resolve) => waits.push(() => resolve({ id: `made${made++}` }))));
    const grid = mount({ sync: true, extra: { createRow } });
    grid.type({ row: 3, col: 2 }, "x");
    await grid.settle();
    grid.setData((prev) => [...prev, row("other")]);
    await act(async () => waits.splice(0).forEach((resolve) => resolve()));
    await grid.settle();
    expect([createRow.mock.calls.length, grid.extras()]).toEqual([2, ["made1.right0=x"]]);
  });

  it("opens the next page from the blank row of a full last page, once for two texts", async () => {
    const grid = mount({ sync: true, extra: { pageSize: 2 } });
    grid.type({ row: 2, col: 2 }, "x");
    grid.type({ row: 2, col: 3 }, "y");
    await grid.settle();
    expect([grid.get().page, grid.get().data.length, grid.extras()]).toEqual([2, 3, ["new0.right0=x", "new0.right1=y"]]);
  });

  it("stays while the grid turns read-only, and lands when it is writable again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount();
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    grid.setExtra({ readOnly: true });
    await grid.settle();
    expect(grid.get().blankWrites.map(({ text }) => text)).toEqual(["x"]);
    // the first insert never answers: the grid stopped waiting for it
    grid.pending.shift();
    grid.setExtra({});
    await grid.settle();
    await grid.answer();
    expect([grid.extras(), grid.get().blankWrites]).toEqual([["r0.right1=x"], []]);
  });

  it("reports a value that a read-only column of the app cannot take", async () => {
    const onError = vi.fn();
    const grid = mount({ sync: true, define: (id) => col(id, { readOnly: true }), extra: { onError } });
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    expect(onError.mock.calls.map(([event]) => event.code)).toEqual(["column-action-failed"]);
  });
});

describe("a text that waits, round two", () => {
  it("never lands in a column that someone else appends at the end", async () => {
    const grid = mount();
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    grid.setColumns((prev) => [...prev, col("theirs")]);
    await grid.answer();
    expect(grid.extras()).toEqual(["r0.right0=x"]);
  });

  it("keeps a later text on its own column when the app adds fewer than it needs", async () => {
    const grid = mount();
    grid.type({ row: 0, col: 2 }, "x");
    grid.type({ row: 1, col: 4 }, "y");
    await grid.settle();
    await grid.answer();
    await grid.answer();
    expect([grid.ids(), grid.extras()]).toEqual([["a", "b", "right0", "right1", "right2"], ["r0.right0=x", "r1.right2=y"]]);
  });

  it("follows a row whose id the server swaps, and so does an open editor", async () => {
    const grid = mount();
    grid.type({ row: 1, col: 2 }, "x");
    act(() => grid.get().actions.startEditingAt({ row: 1, col: 3 }, "y"));
    await grid.settle();
    act(() => grid.get().actions.replaceRowId("r1", { ...row("r1"), id: "server" }));
    expect(grid.get().blankEdit?.rowId).toBe("server");
    await grid.answer();
    expect(grid.extras()).toEqual(["server.right0=x"]);
  });

  it.each([
    ["a controlled page", { pageSize: 2, page: 1 }],
    ["a sort", { sortState: [{ columnId: "a", direction: "desc" as const }] }],
  ])("shares the new row with the text before it under %s", async (_name, extra) => {
    const grid = mount({ sync: true, extra });
    grid.type({ row: 2, col: 2 }, "x");
    grid.type({ row: 2, col: 3 }, "y");
    await grid.settle();
    expect([grid.get().data.length, grid.extras()]).toEqual([3, ["new0.right0=x", "new0.right1=y"]]);
  });

  it("is written when the user hides the new column, for a real and for a blank row", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const grid = mount({ sync: true, extra: { createRow: () => gate.then(() => ({ id: "made" })) } });
    grid.type({ row: 2, col: 2 }, "x");
    await grid.settle();
    act(() => grid.get().actions.setColumnHidden("right0", true));
    await act(async () => release());
    await grid.settle();
    expect(grid.extras()).toEqual(["made.right0=x"]);
  });

  it("lands on its own row when the app takes spareColumn away meanwhile", async () => {
    const grid = mount();
    grid.type({ row: 1, col: 2 }, "x");
    await grid.settle();
    grid.setExtra({ spareColumn: undefined });
    grid.setData((prev) => [row("early"), ...prev]);
    await grid.answer();
    expect(grid.extras()).toEqual(["r1.right0=x"]);
  });

  it("goes on with the next text when createRow never answers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const grid = mount({ sync: true, extra: { gateTimeoutMs: 60, createRow: () => (calls++ === 0 ? new Promise<Row>(() => {}) : { id: "made" }) } });
    grid.type({ row: 2, col: 2 }, "lost");
    grid.type({ row: 0, col: 3 }, "y");
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    await vi.waitFor(
      async () => {
        await grid.settle();
        act(() => grid.internal()._cancelBlankEdit());
        act(() => grid.get().actions.cancelEditing());
        await grid.settle();
        expect(grid.extras().filter((entry) => entry.endsWith("=y"))).toHaveLength(1);
      },
      { timeout: 10_000 },
    );
  });

  it("does not turn the page of a user who went to an earlier one", async () => {
    const grid = mount({ rows: [row("r0"), row("r1"), row("r2"), row("r3")], extra: { pageSize: 2 } });
    act(() => grid.get().actions.setPage(2));
    grid.type({ row: 2, col: 2 }, "x");
    await grid.settle();
    act(() => grid.get().actions.setPage(1));
    await grid.answer();
    expect([grid.get().page, grid.extras()]).toEqual([1, ["new0.right0=x"]]);
  });

  it("does not start beside a row that is not loaded", () => {
    const grid = mount();
    act(() => grid.store.setState({ data: [grid.get().data[0], undefined] }));
    act(() => grid.get().actions.startEditingAt({ row: 1, col: 2 }, "x"));
    expect(grid.get().blankEdit).toBeNull();
  });
});

describe("an open editor in a blank column", () => {
  it("follows its row, and never sits on a column that arrives under it", async () => {
    const grid = mount();
    act(() => grid.get().actions.startEditingAt({ row: 1, col: 2 }, "x"));
    grid.setData((prev) => [row("early"), ...prev]);
    grid.setColumns((prev) => [...prev, col("theirs")]);
    expect([grid.get().blankEdit?.coord, grid.get().activeCell]).toEqual([{ row: 2, col: 3 }, { row: 2, col: 3 }]);
    act(() => grid.internal()._commitBlankEdit("x"));
    await grid.settle();
    await grid.answer();
    expect(grid.extras()).toEqual(["r1.right0=x"]);
  });
});

describe("a wide paste that waits for its columns", () => {
  it("gives way to a newer paste on the same cells", async () => {
    const grid = mount();
    grid.paste({ row: 0, col: 1 }, "old\twide");
    await grid.settle();
    grid.paste({ row: 0, col: 1 }, "new");
    await grid.answer();
    expect((grid.get().data[0] as Row)["b"]).toBe("new");
  });

  it("follows its row and its column", async () => {
    const grid = mount();
    grid.paste({ row: 1, col: 1 }, "1\t2");
    await grid.settle();
    grid.setData((prev) => [row("early"), ...prev]);
    grid.setColumns((prev) => [col("theirs"), ...prev]);
    await grid.answer();
    expect([(grid.get().data[2] as Row)["b"], grid.extras()]).toEqual(["1", ["r1.right0=2"]]);
  });

  it("lands right after a text that still waits for its column", async () => {
    const grid = mount();
    grid.type({ row: 0, col: 2 }, "x");
    grid.paste({ row: 0, col: 3 }, "p");
    await grid.settle();
    await grid.answer();
    await grid.answer();
    expect([grid.ids(), grid.extras()]).toEqual([["a", "b", "right0", "right1"], ["r0.right0=x", "r0.right1=p"]]);
  });

  it("asks once when the app adds columns that no paste can reach", async () => {
    const grid = mount({ define: (id) => col(id, { selectable: false }) });
    grid.paste({ row: 0, col: 1 }, "1\t2");
    await grid.settle();
    await grid.answer();
    expect([(grid.get().data[0] as Row)["b"], grid.pending.length]).toEqual(["1", 0]);
  });
});

/** A promise that the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

/** A schema that accepts the value once `verdict` settles. */
const acceptsAfter = (verdict: Promise<void>): NonNullable<Col["validate"]> => ({ "~standard": { version: 1, vendor: "test", validate: (value) => verdict.then(() => ({ value })) } });

describe("a text that waits while the grid changes", () => {
  it.each([
    ["its column", (grid: ReturnType<typeof mount>) => grid.setColumns((prev) => prev.filter(({ id }) => id !== "right0"))],
    ["its row", (grid: ReturnType<typeof mount>) => grid.setData((prev) => prev.slice(1))],
  ])("is reported when %s goes away while the schema answers", async (_name, remove) => {
    const onError = vi.fn();
    const verdict = deferred<void>();
    const grid = mount({ sync: true, define: (id) => col(id, { validate: acceptsAfter(verdict.promise) }), extra: { onError } });
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    remove(grid);
    await act(async () => verdict.resolve());
    await grid.settle();
    expect([grid.extras(), onError.mock.calls.map(([event]) => event.code)]).toEqual([[], ["column-action-failed"]]);
  });

  it("shares its blank row with the next text when its column is hidden before it lands", async () => {
    const verdict = deferred<void>();
    const grid = mount({ sync: true, define: (id) => col(id, id === "right0" ? { validate: acceptsAfter(verdict.promise) } : {}) });
    grid.type({ row: 2, col: 2 }, "x");
    grid.type({ row: 2, col: 3 }, "y");
    await grid.settle();
    act(() => grid.get().actions.setColumnHidden("right0", true));
    await act(async () => verdict.resolve());
    await grid.settle();
    expect([grid.get().data.length, grid.extras()]).toEqual([3, ["new0.right0=x", "new0.right1=y"]]);
  });

  it("keeps the ids of its rows apart when a row above it becomes real first", async () => {
    const waits: (() => void)[] = [];
    const grid = mount({ sync: true, extra: { createRow: (index) => new Promise<Row>((resolve) => waits.push(() => resolve({ id: `r${index}` }))) } });
    grid.type({ row: 3, col: 2 }, "x");
    await grid.settle();
    act(() => grid.get().actions.startEditingAt({ row: 2, col: 0 }, "y"));
    await act(async () => waits.pop()?.());
    await grid.settle();
    act(() => grid.get().actions.commitEditing("y"));
    await act(async () => waits.splice(0).forEach((resolve) => resolve()));
    await grid.settle();
    expect([grid.get().data.map((item) => (item as Row).id), grid.extras()]).toEqual([["r0", "r1", "r2", "r3"], ["r3.right0=x"]]);
  });

  it("comes back with its message when the edit starts late", async () => {
    const onError = vi.fn();
    const allowed = deferred<true>();
    const grid = mount({ sync: true, define: (id) => col(id, { validate: () => "no" }), extra: { onError, onBeforeEditStart: () => allowed.promise } });
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    await act(async () => allowed.resolve(true));
    await grid.settle();
    expect([grid.get().editing?.initialText, grid.get().editingError, onError.mock.calls]).toEqual(["x", "no", []]);
  });

  it("is reported when the edit that gives it back is refused late", async () => {
    const onError = vi.fn();
    const grid = mount({ sync: true, define: (id) => col(id, { validate: () => "no" }), extra: { onError, onBeforeEditStart: () => Promise.resolve(false) } });
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    expect([grid.get().blankWrites, onError.mock.calls.map(([event]) => event.code)]).toEqual([[], ["column-action-failed"]]);
  });

  it("asks the app for nothing more after the grid unmounts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount();
    grid.type({ row: 0, col: 2 }, "x");
    grid.type({ row: 0, col: 4 }, "y");
    await grid.settle();
    const asked = grid.pending.length;
    grid.unmount();
    await grid.settle();
    expect([asked, grid.pending.length]).toEqual([1, 1]);
  });

  it("in a blank row under a real column is kept while createRow answers and the cursor moves on", async () => {
    const waits: (() => void)[] = [];
    let made = 0;
    const grid = mount({ extra: { createRow: () => new Promise<Row>((resolve) => waits.push(() => resolve({ id: `made${made++}` }))) } });
    act(() => grid.get().actions.startEditingAt({ row: 2, col: 0 }, "x"));
    act(() => grid.get().actions.selectCellAt({ row: 0, col: 0 }));
    for (let i = 0; i < 3; i++) {
      await act(async () => waits.splice(0).forEach((resolve) => resolve()));
      await grid.settle();
    }
    expect([grid.get().data.map((item) => (item as Row)["a"]), grid.get().activeCell]).toEqual([["a-r0", "a-r1", "x"], { row: 0, col: 0 }]);
  });
});

describe("texts typed across a blank row while createRow answers", () => {
  /** An app whose `createRow` promises settle in call order, one per `settleRow`. */
  function mountSlow(extra: Extra = {}) {
    const waits: (() => void)[] = [];
    let made = 0;
    const grid = mount({ extra: { ...extra, createRow: () => new Promise<Row>((resolve) => waits.push(() => resolve({ id: `made${made++}` }))) } });
    const start = (at: { row: number; col: number }, text: string) => {
      act(() => grid.get().actions.selectCellAt(at));
      act(() => grid.get().actions.startEditingAt(at, text));
    };
    const settleRows = async () => {
      for (let i = 0; i < 12; i++) {
        await act(async () => waits.shift()?.());
        await grid.settle();
      }
    };
    return { grid, start, settleRows };
  }

  it.each([2, 4])("fill one row, from blank view row %i on", async (row) => {
    const { grid, start, settleRows } = mountSlow();
    start({ row, col: 0 }, "x");
    start({ row, col: 1 }, "y");
    await settleRows();
    expect(grid.get().editing).toMatchObject({ coord: { row, col: 1 }, initialText: "y" });
    act(() => grid.get().actions.commitEditing("y"));
    await grid.settle();
    expect(grid.get().data).toHaveLength(row + 1);
    expect(grid.get().data[row]).toMatchObject({ a: "x", b: "y" });
  });

  it("fill one row when the cursor leaves both texts", async () => {
    const { grid, start, settleRows } = mountSlow();
    start({ row: 3, col: 0 }, "x");
    start({ row: 3, col: 1 }, "y");
    act(() => grid.get().actions.selectCellAt({ row: 0, col: 0 }));
    await settleRows();
    expect(grid.get().data).toHaveLength(4);
    expect([grid.get().data[3], grid.get().activeCell]).toMatchObject([{ a: "x", b: "y" }, { row: 0, col: 0 }]);
  });

  it("fill one row on a full client page", async () => {
    const { grid, start, settleRows } = mountSlow({ pageSize: 2 });
    start({ row: 2, col: 0 }, "x");
    start({ row: 2, col: 1 }, "y");
    await settleRows();
    act(() => grid.get().actions.commitEditing("y"));
    await grid.settle();
    expect(grid.get().data).toHaveLength(3);
    expect(grid.get().data[2]).toMatchObject({ a: "x", b: "y" });
  });

  it.each(["commits", "is cancelled"])("wait for the open draft of the same row until it %s", async (end) => {
    const grid = mount();
    grid.type({ row: 3, col: 2 }, "z");
    await grid.settle();
    act(() => grid.get().actions.startEditingAt({ row: 3, col: 0 }, "x"));
    await grid.answer();
    expect([grid.get().data.length, grid.get().editing?.coord]).toEqual([2, { row: 3, col: 0 }]);
    act(() => (end === "commits" ? grid.get().actions.commitEditing("x") : grid.get().actions.cancelEditing()));
    await grid.settle();
    expect(grid.get().data).toHaveLength(4);
    expect(grid.get().data[3]).toMatchObject(end === "commits" ? { a: "x", right0: "z" } : { right0: "z" });
  });

  it.each<number | "grow">([3, "grow"])("open the second one on the row the first one made (spareRow=%s)", async (spareRow) => {
    const { grid, start, settleRows } = mountSlow({ spareRow });
    start({ row: 2, col: 0 }, "x");
    act(() => grid.get().actions.selectCellAt({ row: 2, col: 1 }));
    await grid.settle();
    act(() => grid.get().actions.startEditingAt({ row: 2, col: 1 }, "y"));
    await settleRows();
    expect(grid.get()).toMatchObject({ activeCell: { row: 2, col: 1 }, editing: { coord: { row: 2, col: 1 }, initialText: "y" } });
    act(() => grid.get().actions.commitEditing("y"));
    await grid.settle();
    expect(grid.get().data).toHaveLength(3);
    expect(grid.get().data[2]).toMatchObject({ a: "x", b: "y" });
  });

  it("keep a start that onBeforeEditStart decides on when the row becomes real", async () => {
    const { grid, start, settleRows } = mountSlow({ onBeforeEditStart: () => true });
    grid.type({ row: 2, col: 2 }, "z");
    await grid.settle();
    await grid.answer();
    start({ row: 2, col: 1 }, "y");
    await settleRows();
    expect(grid.get().data).toHaveLength(3);
    expect(grid.get()).toMatchObject({ activeCell: { row: 2, col: 1 }, editing: { coord: { row: 2, col: 1 }, initialText: "y" } });
  });

  it("both land when a filter hides the row the first one made", async () => {
    const { grid, start, settleRows } = mountSlow({ pageSize: 5, defaultFilterState: [{ columnId: "a", operator: "contains", value: "a-" }] });
    start({ row: 2, col: 0 }, "x");
    act(() => grid.get().actions.selectCellAt({ row: 2, col: 1 }));
    await grid.settle();
    act(() => grid.get().actions.startEditingAt({ row: 2, col: 1 }, "y"));
    await settleRows();
    expect(grid.get().data).toHaveLength(3);
    expect(grid.get().data[2]).toMatchObject({ a: "x", b: "y" });
  });

  it.each(["rejects", "times out"])("land when the async validate of a checkbox in the blank rows %s", async (end) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail!: (error: Error) => void;
    const validate: NonNullable<Col["validate"]> = { "~standard": { version: 1, vendor: "test", validate: () => new Promise((_, reject) => (fail = reject)) } };
    const grid = mount({ extra: { columns: [col("a"), { ...col("b"), type: "checkbox", validate }], gateTimeoutMs: end === "times out" ? 20 : undefined } });
    act(() => grid.internal()._activateCellAt({ row: 2, col: 1 }));
    expect(grid.get().spareDraft).not.toBeNull();
    if (end === "rejects") await act(async () => fail(new Error("offline")));
    else await act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));
    await grid.settle();
    expect(grid.get().spareDraft).toBeNull();
    act(() => grid.internal()._landBlankWrites([{ coord: { row: 2, col: 0 }, rowId: null, columnId: "a", text: "z" }]));
    await grid.settle();
    expect(grid.get().data[2]).toMatchObject({ a: "z" });
  });

  it("keep the start in a blank row when a text in a blank column lands meanwhile", async () => {
    const { grid, start, settleRows } = mountSlow();
    grid.type({ row: 0, col: 2 }, "z");
    await grid.settle();
    start({ row: 3, col: 0 }, "x");
    await grid.answer();
    expect(grid.extras()).toEqual(["r0.right0=z"]);
    await settleRows();
    expect(grid.get().editing).toMatchObject({ coord: { row: 3, col: 0 }, initialText: "x" });
  });
});

describe("a paste beside blank rows and columns", () => {
  it("that starts on a row that is not loaded asks for no column", async () => {
    const grid = mount();
    act(() => grid.store.setState({ data: [undefined, grid.get().data[1]] }));
    grid.paste({ row: 0, col: 1 }, "p\tq\nr\ts");
    await grid.settle();
    expect(grid.pending).toEqual([]);
  });

  it("adds no row under the data with enablePasteNewRows={false}", async () => {
    const grid = mount({ extra: { enablePasteNewRows: false } });
    grid.paste({ row: 1, col: 0 }, "p\nq");
    await grid.settle();
    expect(grid.get().data.map((item) => (item as Row)["a"])).toEqual(["a-r0", "p"]);
  });
});

describe("while the app takes its time", () => {
  const cells = (grid: ReturnType<typeof mount>) => grid.get().data.map((item) => (item as Row)["b"]);
  const slowRows = (extra: Extra = {}) => {
    const waits: (() => void)[] = [];
    let made = 0;
    const grid = mount({ extra: { ...extra, createRow: () => new Promise<Row>((resolve) => waits.push(() => resolve({ id: `made${made++}` }))) } });
    return { grid, nextRow: async () => { await act(async () => waits.shift()?.()); await grid.settle(); }, rowsArrive: async () => { await act(async () => waits.splice(0).forEach((resolve) => resolve())); await grid.settle(); } };
  };

  it("Tab from the last real column of a blank row goes on to the blank column", async () => {
    const grid = mount();
    act(() => grid.get().actions.startEditingAt({ row: 3, col: 1 }, "x"));
    act(() => grid.get().actions.commitEditing("x", { dx: 1, dy: 0 }));
    await grid.settle();
    expect(grid.get().activeCell).toEqual({ row: 3, col: 2 });
    expect(grid.get().data[3]).toMatchObject({ b: "x" });
  });

  it("a text typed after a real column was hidden gets the column of its own place", async () => {
    const grid = mount();
    grid.type({ row: 0, col: 2 }, "x");
    await grid.settle();
    act(() => grid.get().actions.setColumnHidden("b", true));
    grid.type({ row: 0, col: 2 }, "y");
    await grid.answer();
    await grid.answer();
    expect(grid.extras()).toEqual(["r0.right0=x", "r0.right1=y"]);
  });

  it("a text that lands on a new page leaves the page of a cursor in the data", async () => {
    const grid = mount({ extra: { pageSize: 2 } });
    grid.type({ row: 2, col: 2 }, "x");
    act(() => grid.get().actions.selectCellAt({ row: 0, col: 0 }));
    await grid.settle();
    await grid.answer();
    expect(grid.extras()).toEqual(["new0.right0=x"]);
    expect([grid.get().page, grid.get().activeCell]).toEqual([1, { row: 0, col: 0 }]);
  });

  it("a refused text comes back only after the text that starts in another blank cell", async () => {
    const { grid, nextRow } = slowRows({ columns: [col("a"), col("b", { type: "number" }), col("c")] });
    act(() => grid.internal()._landBlankWrites([{ coord: { row: 2, col: 1 }, rowId: null, columnId: "b", text: "abc" }]));
    await grid.settle();
    act(() => grid.get().actions.selectCellAt({ row: 2, col: 2 }));
    act(() => grid.get().actions.startEditingAt({ row: 2, col: 2 }, "x"));
    for (let i = 0; i < 4; i++) await nextRow();
    expect(grid.get().editing).toMatchObject({ columnId: "c", initialText: "x" });
  });

  it("a text that lands in a hidden column leaves the cursor in the blank rows", async () => {
    const { grid, rowsArrive } = slowRows();
    grid.type({ row: 4, col: 2 }, "x");
    await grid.settle();
    await grid.answer();
    act(() => grid.get().actions.setColumnHidden("right0", true));
    act(() => grid.get().actions.selectCellAt({ row: 4, col: 0 }));
    for (let i = 0; i < 3; i++) await rowsArrive();
    expect(grid.get().data).toHaveLength(5);
    expect([grid.extras(), grid.get().activeCell]).toEqual([["made2.right0=x"], { row: 4, col: 0 }]);
  });

  it("a paste after a paste that still waits lands at its own place", async () => {
    const grid = mount();
    grid.paste({ row: 0, col: 2 }, "1\t2\t3");
    await grid.settle();
    grid.paste({ row: 1, col: 3 }, "x");
    await grid.answer();
    await grid.answer();
    expect(grid.extras()).toContain("r1.right1=x");
    expect(grid.ids()).toHaveLength(5);
  });

  it("a paste beside a waiting text in one blank row lands in that row", async () => {
    const grid = mount();
    grid.type({ row: 2, col: 2 }, "x");
    await grid.settle();
    grid.paste({ row: 2, col: 3 }, "p");
    await grid.answer();
    await grid.answer();
    expect(grid.extras()).toEqual(["new0.right0=x", "new0.right1=p"]);
  });

  it("a paste lands while the user types in another cell, and leaves that editor and its cursor alone", async () => {
    const grid = mount();
    grid.paste({ row: 0, col: 1 }, "p\tq");
    await grid.settle();
    act(() => grid.get().actions.startEditingAt({ row: 1, col: 0 }, "typed"));
    await grid.answer();
    expect([cells(grid), grid.extras()]).toEqual([["p", "b-r1"], ["r0.right0=q"]]);
    expect(grid.get()).toMatchObject({ activeCell: { row: 1, col: 0 }, editing: { coord: { row: 1, col: 0 }, initialText: "typed" } });
  });

  it("a paste that lands late leaves the cursor where the user went", async () => {
    const grid = mount();
    grid.paste({ row: 0, col: 2 }, "p");
    await grid.settle();
    act(() => grid.get().actions.selectCellAt({ row: 1, col: 0 }));
    await grid.answer();
    expect([grid.extras(), grid.get().activeCell]).toEqual([["r0.right0=p"], { row: 1, col: 0 }]);
  });
});
