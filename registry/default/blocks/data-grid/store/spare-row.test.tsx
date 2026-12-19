import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { getInternalActions } from "./internal-actions";
import { spareRowShown } from "./spare-row-view";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import type { GridAction } from "../types";

type Row = { id: string; name: string; n: number };
const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
];
const rows: Row[] = [
  { id: "r0", name: "c", n: 3 },
  { id: "r1", name: "a", n: 1 },
  { id: "r2", name: "b", n: 2 },
];

function mount(extra: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  let next = 0;
  const createRow = vi.fn((_index: number, _ctx: unknown): Row => ({ id: `new${next++}`, name: "", n: 0 }));
  const changes: DataChange<Row>[] = [];
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const tree = (props: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(r: Row) => r.id} spareRow createRow={createRow} onDataChange={(_next, change) => changes.push(change)} {...props}>
      <Probe />
    </DataGridProvider>
  );
  const { rerender } = render(tree(extra));
  const store = api!;
  const setProps = (props: Partial<DataGridSyncProps<Row>>) => rerender(tree({ ...extra, ...props }));
  const names = () => store.getState().viewIndex.map((i) => (store.getState().data[i] as Row).name);
  return { store, createRow, changes, names, setProps, actions: () => store.getState().actions, internal: () => getInternalActions(store) };
}

describe("spareRowShown", () => {
  it.each([
    ["the default grid", {}, true],
    ["a read-only grid", { readOnly: true }, false],
    ["a grid without createRow", { createRow: undefined }, false],
    ["a grid with spareRow off", { spareRow: false }, false],
    ["a page that is not the last", { pageSize: 2 }, false],
    ["the last page", { pageSize: 2, page: 2 }, true],
  ] as const)("is %s: %s", (_name, extra, shown) => {
    const { store } = mount(extra);
    expect(spareRowShown(store.getState())).toBe(shown);
  });

  it("is false while every matching row is selected", () => {
    const { store } = mount();
    act(() => store.setState({ allMatching: true }));
    expect(spareRowShown(store.getState())).toBe(false);
  });
});

describe("the spare row", () => {
  it("warns once in development when createRow is missing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mount({ createRow: undefined });
    expect(warn.mock.calls.filter(([m]) => String(m).includes("spareRow needs createRow"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("takes the cursor after the last row, and no further", () => {
    const { store, internal } = mount();
    act(() => store.getState().actions.selectCellAt({ row: 2, col: 0 }));
    act(() => internal()._moveActiveCell({ dx: 0, dy: 1 }));
    expect(store.getState().activeCell).toEqual({ row: 3, col: 0 });
    act(() => internal()._moveActiveCell({ dx: 0, dy: 1 }));
    expect(store.getState().activeCell).toEqual({ row: 3, col: 0 });
  });

  it("typing creates one row through createRow and writes it as one insert", () => {
    const { store, createRow, changes, actions } = mount();
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    expect(createRow).toHaveBeenCalledTimes(1);
    expect(createRow.mock.calls[0]![0]).toBe(3);
    expect(createRow.mock.calls[0]![1]).toMatchObject({ source: "spare", position: "below", anchorRowId: "r2" });
    expect(store.getState().data).toHaveLength(3);
    act(() => actions().commitEditing("d", { dx: 0, dy: 1 }));
    expect(store.getState().data).toHaveLength(4);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.ops).toEqual([{ type: "insert", rowId: "new0", row: { id: "new0", name: "d", n: 0 }, index: 3 }]);
    // Enter moves to the next spare row
    expect(store.getState().activeCell).toEqual({ row: 4, col: 0 });
    expect(store.getState().spareDraft).toBeNull();
  });

  it("Escape and an unchanged value leave no row", () => {
    const { store, changes, actions } = mount();
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    act(() => actions().cancelEditing());
    expect(store.getState().spareDraft).toBeNull();
    act(() => actions().startEditingAt({ row: 3, col: 0 }));
    act(() => actions().commitEditing(""));
    expect(store.getState().data).toHaveLength(3);
    expect(changes).toEqual([]);
    expect(store.getState().spareDraft).toBeNull();
  });

  it.each([
    ["a sort", { defaultSortState: [{ columnId: "name", direction: "asc" as const }] }],
    ["a filter that hides it", { defaultFilterState: [{ columnId: "name", operator: "notEquals", value: "0" }] }],
  ])("keeps a new row last and the cursor on the next spare row under %s, until the next sort", (_name, extra) => {
    const { store, actions, names } = mount(extra);
    expect([...names()].sort()).toEqual(["a", "b", "c"]);
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "0"));
    act(() => actions().commitEditing("0", { dx: 0, dy: 1 }));
    expect(names().at(-1)).toBe("0");
    expect(store.getState().viewStale).toBe(true);
    expect(store.getState().activeCell).toEqual({ row: 4, col: 0 });
    act(() => actions().setSortState([{ columnId: "name", direction: "desc" }]));
    expect(names()).toEqual("defaultSortState" in extra ? ["c", "b", "a", "0"] : ["c", "b", "a"]);
  });

  it("counts a new row in the search matches", () => {
    const { store, actions } = mount();
    act(() => actions().setSearchText("zz"));
    expect(store.getState().searchMatches).toHaveLength(0);
    act(() => actions().startEditingAt({ row: store.getState().viewIndex.length, col: 0 }, "zz"));
    act(() => actions().commitEditing("zz"));
    expect(store.getState().searchMatches).toHaveLength(1);
  });

  it("opens on its own draft while an edit with an error is open", () => {
    const strict: ColumnDef<Row, unknown>[] = columns.map((column) => (column.id === "name" ? { ...column, validate: (value: unknown) => (value === "bad" ? "no" : null) } : column));
    const { store, actions } = mount({ columns: strict });
    act(() => actions().startEditingAt({ row: 0, col: 0 }, "bad"));
    act(() => actions().commitEditing("bad"));
    expect(store.getState().editingError).toBeTruthy();
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    expect(store.getState().editing?.rowId).toBe("new0");
    expect(store.getState().spareDraft?.rowId).toBe("new0");
  });

  it("keeps the cursor on the cell a click chose while the edit commits", () => {
    const { store, actions, names } = mount();
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "Ada"));
    act(() => actions().selectCellAt({ row: 3, col: 1 }));
    act(() => actions().commitEditing("Ada"));
    expect(names()).toEqual(["c", "a", "b", "Ada"]);
    expect(store.getState().activeCell).toEqual({ row: 3, col: 1 });
    expect(store.getState().selection.current?.cell).toEqual({ row: 3, col: 1 });
  });

  it("stays on its page when a click on a data row commits the edit", () => {
    const onPageChange = vi.fn();
    const { store, actions } = mount({ defaultPageSize: 3, onPageChange });
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    act(() => actions().selectCellAt({ row: 1, col: 1 }));
    act(() => actions().commitEditing("d"));
    expect(store.getState().data).toHaveLength(4);
    expect(onPageChange).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ page: 1, activeCell: { row: 1, col: 1 } });
  });

  it("adds no row for a typed value that was cleared again, also when createRow sets no field", () => {
    const { store, actions, changes } = mount({ createRow: () => ({ id: "bare" }) as Row });
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "a"));
    act(() => actions().commitEditing(""));
    expect(changes).toHaveLength(0);
    expect(store.getState()).toMatchObject({ editing: null, spareDraft: null });
  });

  it("adds no row when the user clears a default value of createRow", () => {
    const { actions, changes } = mount({ createRow: () => ({ id: "named", name: "Untitled", n: 0 }) });
    act(() => actions().startEditingAt({ row: 3, col: 0 }));
    act(() => actions().commitEditing(""));
    expect(changes).toHaveLength(0);
  });

  it("turns a full last page with the new row, and goes on typing there", () => {
    const onPageChange = vi.fn();
    const { store, actions, names } = mount({ defaultPageSize: 3, onPageChange });
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    act(() => actions().commitEditing("d", { dx: 0, dy: 1 }));
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
    expect(names()).toEqual(["d"]);
    expect(store.getState()).toMatchObject({ page: 2, activeCell: { row: 1, col: 0 } });
    expect(spareRowShown(store.getState())).toBe(true);
  });

  it("asks a controlled page for the next page and leaves the page to the app", () => {
    const onPageChange = vi.fn();
    const { store, actions } = mount({ pageSize: 3, page: 1, onPageChange });
    act(() => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    act(() => actions().commitEditing("d"));
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
    expect(store.getState().page).toBe(1);
  });

  it("opens the editor once an async createRow resolves", async () => {
    let resolve: (row: Row) => void = () => {};
    const createRow = vi.fn(() => new Promise<Row>((r) => (resolve = r)));
    const { store, actions } = mount({ createRow });
    act(() => actions().startEditingAt({ row: 3, col: 1 }, "7"));
    expect(store.getState().editing).toBeNull();
    await act(async () => resolve({ id: "late", name: "", n: 0 }));
    expect(store.getState().editing).toMatchObject({ rowId: "late", columnId: "n", coord: { row: 3, col: 1 } });
    act(() => actions().commitEditing(7));
    expect(store.getState().data.at(-1)).toEqual({ id: "late", name: "", n: 7 });
  });

  describe("while an async createRow is pending", () => {
    const late: Row = { id: "late", name: "", n: 0 };
    function mountPending(extra: Partial<DataGridSyncProps<Row>> = {}) {
      const answers: ((row: Row) => void)[] = [];
      const signals: AbortSignal[] = [];
      const createRow = vi.fn((_index: number, ctx: { signal: AbortSignal }) => {
        signals.push(ctx.signal);
        return new Promise<Row>((r) => answers.push(r));
      });
      const g = mount({ createRow, ...extra });
      act(() => g.actions().selectCellAt({ row: 3, col: 0 }));
      return { ...g, createRow, answers, signals, type: (text: string) => act(() => g.actions().startEditingAt({ row: 3, col: 0 }, text)) };
    }

    it("keeps every typed key and asks for one row", async () => {
      const g = mountPending();
      g.type("a");
      g.type("b");
      expect(g.createRow).toHaveBeenCalledTimes(1);
      await act(async () => g.answers[0]!(late));
      const s = g.store.getState();
      expect(s.spareDraft?.rowId).toBe("late");
      expect(s.editing).toMatchObject({ rowId: "late", initialText: "ab" });
    });

    it("adds no extra row on a click, and keeps the typed text", async () => {
      const g = mountPending();
      g.type("a");
      act(() => g.internal()._addSpareRow());
      expect(g.createRow).toHaveBeenCalledTimes(1);
      expect(g.signals[0]!.aborted).toBe(false);
      await act(async () => g.answers[0]!(late));
      expect(g.store.getState().data).toHaveLength(3);
      expect(g.store.getState().editing).toMatchObject({ rowId: "late", initialText: "a" });
    });

    it("drops the start when the user edits another cell meanwhile", async () => {
      const g = mountPending();
      g.type("a");
      act(() => g.actions().selectCellAt({ row: 1, col: 0 }));
      act(() => g.actions().startEditingAt({ row: 1, col: 0 }, "x"));
      expect(g.signals[0]!.aborted).toBe(true);
      await act(async () => g.answers[0]!(late));
      expect(g.store.getState().editing).toMatchObject({ rowId: "r1", initialText: "x" });
      expect(g.store.getState().spareDraft).toBeNull();
    });

    it("starts again after Escape, and does not join the cancelled start", async () => {
      const g = mountPending();
      g.type("a");
      act(() => g.actions().cancelEditing());
      expect(g.signals[0]!.aborted).toBe(true);
      g.type("b");
      expect(g.createRow).toHaveBeenCalledTimes(2);
      await act(async () => g.answers[1]!(late));
      expect(g.store.getState().editing).toMatchObject({ rowId: "late", initialText: "b" });
    });

    it("opens on the moved spare row when a row arrives meanwhile", async () => {
      const g = mountPending({ data: rows });
      g.type("a");
      g.setProps({ data: [...rows, { id: "r3", name: "e", n: 5 }] });
      await act(async () => g.answers[0]!(late));
      expect(g.store.getState().editing).toMatchObject({ rowId: "late", coord: { row: 4, col: 0 } });
    });

    it.each([
      ["undefined", undefined, 0],
      ["null", null, 0],
    ])("opens nothing when createRow answers %s", async (_name, answer, reports) => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const g = mountPending();
      g.type("a");
      await act(async () => g.answers[0]!(answer as unknown as Row));
      vi.unstubAllGlobals();
      expect(reportError).toHaveBeenCalledTimes(reports);
      expect(g.store.getState().editing).toBeNull();
      expect(g.store.getState().spareDraft).toBeNull();
    });
  });

  it.each([
    ["false", () => false],
    ["a promise of false", () => Promise.resolve(false)],
  ])("drops the draft when onBeforeEditStart answers %s", async (_name, onBeforeEditStart) => {
    const { store, actions } = mount({ onBeforeEditStart });
    await act(async () => actions().startEditingAt({ row: 3, col: 0 }, "d"));
    expect(store.getState().editing).toBeNull();
    expect(store.getState().spareDraft).toBeNull();
  });
});

describe("a click on the spare row", () => {
  const add = (g: ReturnType<typeof mount>) => act(() => g.internal()._addSpareRow());
  const empty = (id: string, index: number) => [{ type: "insert", rowId: id, row: { id, name: "", n: 0 }, index }];

  it("adds one empty row per click through createRow with source spare, each as one insert", () => {
    const g = mount();
    for (let i = 0; i < 5; i++) add(g);
    expect(g.store.getState().data).toHaveLength(8);
    expect(g.createRow.mock.calls.map(([index]) => index)).toEqual([3, 4, 5, 6, 7]);
    for (const [, ctx] of g.createRow.mock.calls) expect(ctx).toMatchObject({ source: "spare", position: "below", parentId: null });
    expect(g.changes.map((change) => change.ops)).toEqual([empty("new0", 3), empty("new1", 4), empty("new2", 5), empty("new3", 6), empty("new4", 7)]);
  });

  it("puts the cursor on the first editable, selectable cell of the new row", () => {
    const g = mount({
      columns: [
        { id: "act", header: "Act", accessorKey: "name", selectable: false },
        { id: "name", header: "Name", accessorKey: "name", readOnly: true },
        { id: "n", header: "N", accessorKey: "n", type: "number" },
      ],
    });
    add(g);
    expect(g.store.getState().activeCell).toEqual({ row: 3, col: 2 });
    expect(g.store.getState().selection.current?.cell).toEqual({ row: 3, col: 2 });
  });

  it("turns a full last page and puts the cursor on the new row", () => {
    const onPageChange = vi.fn();
    const g = mount({ defaultPageSize: 3, onPageChange });
    add(g);
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
    expect(g.names()).toEqual([""]);
    expect(g.store.getState()).toMatchObject({ page: 2, activeCell: { row: 0, col: 0 } });
  });

  it("keeps the new row last under a sort until the next sort", () => {
    const g = mount({ defaultSortState: [{ columnId: "name", direction: "asc" }] });
    add(g);
    expect(g.names()).toEqual(["a", "b", "c", ""]);
    expect(g.store.getState().activeCell).toEqual({ row: 3, col: 0 });
  });

  it("adds five rows for five fast clicks with an async createRow", async () => {
    const answers: ((row: Row) => void)[] = [];
    const g = mount({ createRow: () => new Promise<Row>((resolve) => answers.push(resolve)) });
    for (let i = 0; i < 5; i++) add(g);
    expect(answers).toHaveLength(5);
    expect(g.store.getState().data).toHaveLength(3);
    await act(async () => answers.forEach((answer, i) => answer({ id: `late${i}`, name: "", n: 0 })));
    expect(g.store.getState().data.slice(3)).toEqual([0, 1, 2, 3, 4].map((i) => ({ id: `late${i}`, name: "", n: 0 })));
    expect(g.changes).toHaveLength(5);
  });

  it.each([
    ["throws", () => {
      throw new Error("no");
    }],
    ["rejects", () => Promise.reject(new Error("no"))],
  ])("adds nothing and reports when createRow %s", async (_name, createRow) => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const g = mount({ createRow });
    await act(async () => g.internal()._addSpareRow());
    vi.unstubAllGlobals();
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(g.store.getState().data).toHaveLength(3);
    expect(g.changes).toHaveLength(0);
  });

  it("adds nothing on a read-only grid or while an edit is open", () => {
    const readOnly = mount({ readOnly: true });
    add(readOnly);
    const editing = mount();
    act(() => editing.actions().startEditingAt({ row: 0, col: 0 }, "x"));
    add(editing);
    expect([readOnly.createRow, editing.createRow].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
    expect([readOnly.changes, editing.changes]).toEqual([[], []]);
  });
});

describe("the spare row across a view rebuild", () => {
  it("keeps the cursor and the open edit on it when the sort changes", () => {
    const { store, actions } = mount();
    act(() => actions().startEditingAt({ row: 3, col: 1 }, "7"));
    act(() => actions().setSortState([{ columnId: "name", direction: "asc" }]));
    expect(store.getState().activeCell).toEqual({ row: 3, col: 1 });
    expect(store.getState().editing?.coord).toEqual({ row: 3, col: 1 });
    expect(store.getState().spareDraft).not.toBeNull();
  });

  it("keeps the cursor on it when an insert moves rows under a sort", () => {
    const { store, actions } = mount({ defaultSortState: [{ columnId: "name", direction: "asc" }] });
    act(() => actions().selectCellAt({ row: 3, col: 0 }));
    act(() => void actions().insertRowsAt(0, 1, "above"));
    expect(store.getState().viewIndex).toHaveLength(4);
    expect(store.getState().activeCell).toEqual({ row: 4, col: 0 });
  });

  const hides: [string, (g: ReturnType<typeof mount>) => void][] = [
    ["readOnly", (g) => g.setProps({ readOnly: true })],
    ["no createRow", (g) => g.setProps({ createRow: undefined })],
    ["spareRow off", (g) => g.setProps({ spareRow: false })],
    ["a groupBy prop", (g) => g.setProps({ groupBy: ["name"] })],
    ["a page size", (g) => g.setProps({ pageSize: 2 })],
    ["setGroupBy", (g) => g.actions().setGroupBy(["name"])],
  ];
  it.each(hides)("%s takes the cursor and the open edit off it", (_name, hide) => {
    for (const editing of [false, true]) {
      const g = mount();
      act(() => (editing ? g.actions().startEditingAt({ row: 3, col: 0 }, "d") : g.actions().selectCellAt({ row: 3, col: 0 })));
      act(() => hide(g));
      const s = g.store.getState();
      expect(s.editing).toBeNull();
      expect(s.spareDraft).toBeNull();
      expect(s.activeCell === null || s.activeCell.row < s.viewIndex.length).toBe(true);
      act(() => s.actions.commitEditing("d"));
      expect(g.changes).toHaveLength(0);
    }
  });

  it.each([
    ["an insert above row 0", (g: ReturnType<typeof mount>) => void g.actions().insertRowsAt(0, 1, "above"), 4],
    ["a data prop that grows", (g: ReturnType<typeof mount>) => g.setProps({ data: [...rows, { id: "r3", name: "e", n: 5 }] }), 4],
  ])("keeps the cursor on it through %s", (_name, write, length) => {
    const g = mount({ data: rows });
    act(() => g.actions().selectCellAt({ row: 3, col: 1 }));
    act(() => write(g));
    expect(g.store.getState().viewIndex).toHaveLength(length);
    expect(g.store.getState().activeCell).toEqual({ row: length, col: 1 });
  });

  it("writes nothing after a refused start", () => {
    const g = mount({ onBeforeEditStart: () => false });
    act(() => g.actions().startEditingAt({ row: 3, col: 0 }, "d"));
    expect(g.store.getState().editing).toBeNull();
    act(() => g.actions().commitEditing("d"));
    expect(g.changes).toHaveLength(0);
    expect(g.store.getState().data).toHaveLength(3);
  });
});

describe("keyboard actions on the spare row", () => {
  const press = (store: StoreApi<DataGridStoreState>, action: GridAction) =>
    act(() => dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));
  it.each<GridAction>(["selectRow", "toggleRow", "clearContents", "insertRowBelow", "insertRowAbove", "duplicateRow", "deleteRows", "moveRowsUp", "moveRowsDown", "extendUp", "extendRight", "extendRowsToStart"])("%s changes nothing", (action) => {
    const g = mount();
    act(() => g.actions().selectCellAt({ row: 3, col: 0 }));
    const before = g.store.getState();
    press(g.store, action);
    const s = g.store.getState();
    expect(g.changes).toHaveLength(0);
    expect(s.data).toBe(before.data);
    expect(s.selection.rows.length).toBe(0);
    expect(s.selection.current?.range).toEqual({ x: 0, y: 3, width: 1, height: 1 });
  });

  it("selectAll covers the data rows only", () => {
    const g = mount();
    act(() => g.actions().selectCellAt({ row: 3, col: 0 }));
    press(g.store, "selectAll");
    press(g.store, "selectAll");
    const range = g.store.getState().selection.current?.range;
    expect(range && range.y + range.height).toBeLessThanOrEqual(3);
  });

  it.each<GridAction>(["moveDown", "moveFirstCell", "moveLastCell"])("%s reaches it on an empty grid", (action) => {
    const g = mount({ defaultData: [] });
    press(g.store, action);
    expect(g.store.getState().activeCell?.row).toBe(0);
  });

  it("moveUp leaves it for the last row", () => {
    const g = mount();
    act(() => g.actions().selectCellAt({ row: 3, col: 1 }));
    press(g.store, "moveUp");
    expect(g.store.getState().activeCell).toEqual({ row: 2, col: 1 });
  });
});

describe("a checkbox on the spare row", () => {
  type Task = { id: string; title: string; done: boolean; note?: string };
  const taskColumns: ColumnDef<Task, unknown>[] = [
    { id: "title", header: "Title", accessorKey: "title" },
    { id: "done", header: "Done", accessorKey: "done", type: "checkbox" },
  ];
  function mountTasks(extra: Partial<DataGridSyncProps<Task>> = {}) {
    let api: StoreApi<DataGridStoreState> | null = null;
    const createRow = vi.fn((): Task => ({ id: "t-new", title: "", done: false }));
    const changes: DataChange<Task>[] = [];
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    render(
      <DataGridProvider columns={taskColumns} defaultData={[{ id: "t0", title: "a", done: false }]} getRowId={(r: Task) => r.id} spareRow createRow={createRow} onDataChange={(_next, change) => changes.push(change)} {...extra}>
        <Probe />
      </DataGridProvider>,
    );
    return { store: api!, createRow, changes };
  }
  const press = (store: StoreApi<DataGridStoreState>, action: GridAction) =>
    act(() => dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));

  it("Space creates the row with the box checked, as one insert, and keeps the cursor on it", () => {
    const { store, createRow, changes } = mountTasks();
    act(() => store.getState().actions.selectCellAt({ row: 1, col: 1 }));
    press(store, "edit");
    expect(createRow).toHaveBeenCalledTimes(1);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.ops).toEqual([{ type: "insert", rowId: "t-new", row: { id: "t-new", title: "", done: true }, index: 1 }]);
    expect(store.getState().activeCell).toEqual({ row: 1, col: 1 });
    expect(store.getState().spareDraft).toBeNull();
    expect(store.getState().editing).toBeNull();
  });

  it("Space on a read-only checkbox adds one empty row, unchecked", () => {
    const columns = taskColumns.map((column) => (column.id === "done" ? { ...column, readOnly: true } : column));
    const { store, createRow, changes } = mountTasks({ columns });
    act(() => store.getState().actions.selectCellAt({ row: 1, col: 1 }));
    press(store, "edit");
    expect(createRow).toHaveBeenCalledTimes(1);
    expect(changes[0]!.ops).toEqual([{ type: "insert", rowId: "t-new", row: { id: "t-new", title: "", done: false }, index: 1 }]);
    expect(store.getState().activeCell).toEqual({ row: 1, col: 0 });
  });

  describe("while the edit of another spare cell shows an error", () => {
    const strict = taskColumns.map((column) => (column.id === "title" ? { ...column, validate: (value: unknown) => (value === "bad" ? "no" : null) } : column));
    const failEdit = (store: StoreApi<DataGridStoreState>) => {
      act(() => store.getState().actions.startEditingAt({ row: 1, col: 0 }, "bad"));
      act(() => store.getState().actions.commitEditing("bad"));
      expect(store.getState().editingError).toBeTruthy();
    };

    it("a checked box ends that edit", () => {
      const { store, changes } = mountTasks({ columns: strict });
      failEdit(store);
      act(() => getInternalActions(store)._activateCellAt({ row: 1, col: 1 }));
      expect(changes).toHaveLength(1);
      expect(store.getState()).toMatchObject({ editing: null, editingError: null, spareDraft: null });
    });

    it("a refused start ends that edit", () => {
      const { store, changes } = mountTasks({ columns: [...strict, { id: "note", header: "Note", accessorKey: "note" }], onBeforeEditStart: ({ columnId }) => columnId !== "note" });
      failEdit(store);
      act(() => store.getState().actions.startEditingAt({ row: 1, col: 2 }, "x"));
      expect(changes).toHaveLength(0);
      expect(store.getState()).toMatchObject({ editing: null, editingError: null, spareDraft: null });
    });
  });

  it("typing into the checkbox cell of the spare row creates no row", () => {
    const { store, createRow, changes } = mountTasks();
    act(() => store.getState().actions.startEditingAt({ row: 1, col: 1 }, "x"));
    expect(createRow).not.toHaveBeenCalled();
    expect(store.getState().editing).toBeNull();
    expect(changes).toEqual([]);
  });
});
