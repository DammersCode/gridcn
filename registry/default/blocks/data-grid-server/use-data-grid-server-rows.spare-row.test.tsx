import { useState } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, defineColumns, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore } from "@/registry/default/blocks/data-grid/store";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { pasteText } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { lastCursorRow, spareRowMode, spareRowShown } from "@/registry/default/blocks/data-grid/store/spare-row-view";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";
import { useDataGridServerRows, type ServerRowsAnswer, type ServerRowsPageRequest, type ServerRowsRequest, type UseDataGridServerRowsResult, type UseDataGridServerRowsScrollResult } from "./use-data-grid-server-rows";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text" }] as const);
const SIZE = 10;
const TOTAL = 25;
const rowAt = (index: number): Row => ({ id: `r${index}`, name: `Person ${index}` });
const createRow = () => ({ id: "new", name: "" });

function useStoreProbe(onStore: (store: StoreApi<DataGridStoreState>) => void) {
  onStore(useDataGridRawStore());
}

function scrollSetup(source: "counted" | "offset", refuse = false, refreshAfterSave: false | undefined = false) {
  // the fake server keeps the rows it accepts, so a reload after the insert still has them
  const table = Array.from({ length: TOTAL }, (_, i) => rowAt(i));
  const onSave = vi.fn((change: DataChange<Row>): Promise<void> => {
    if (refuse) return Promise.reject(new Error("refused"));
    for (const op of change.ops) if (op.type === "insert") table.splice(op.index, 0, op.row);
    return Promise.resolve();
  });
  const fetchRows = vi.fn(({ start, end }: ServerRowsRequest<number>): Promise<ServerRowsAnswer<Row, number>> => {
    const stop = Math.min(end, table.length);
    const rows = table.slice(start, Math.max(start, stop));
    return Promise.resolve(source === "counted" ? { rows, totalRowCount: table.length } : { rows, hasMore: stop < table.length });
  });
  let server!: UseDataGridServerRowsScrollResult<Row>;
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    useStoreProbe((s) => (store = s));
    return null;
  }
  function Harness() {
    server = useDataGridServerRows<Row, number>({ mode: "scroll", loadDelayMs: 0, getRowId: (r) => r.id, fetchRows, blockSize: SIZE, overscan: 0, refreshAfterSave });
    return (
      <DataGridProvider {...server.providerProps} columns={columns} onSave={onSave} spareRow createRow={createRow}>
        <DataGridRoot>
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  return {
    onSave,
    state: () => store.getState(),
    window: (end: number, start = 0) => act(() => server.gridProps.onRenderedRowsChange?.({ start, end })),
    ready: () => waitFor(() => expect(store.getState().data).toBe(server.providerProps.data)),
  };
}

describe("the spare row of a scroll source", () => {
  it("shows inline only once the last row of the result is loaded", async () => {
    const grid = scrollSetup("counted");
    await waitFor(() => expect(grid.state().totalRowCount).toBe(TOTAL));
    await grid.ready();
    expect(spareRowShown(grid.state())).toBe(false);
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    expect(spareRowMode(grid.state())).toBe("inline");
    expect(grid.state().viewIndex.length).toBe(TOTAL);
  });

  it("shows once a sequential source answers hasMore: false", async () => {
    const grid = scrollSetup("offset");
    await grid.ready();
    expect(spareRowShown(grid.state())).toBe(false);
    for (let end = 20; end <= 40 && !spareRowShown(grid.state()); end += 10) {
      grid.window(end, end - 10);
      await grid.ready();
    }
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
  });

  it("sends the new row to onSave as one insert", async () => {
    const grid = scrollSetup("counted");
    const { onSave } = grid;
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Zed"));
    act(() => grid.state().actions.commitEditing("Zed"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].ops).toEqual([{ type: "insert", index: TOTAL, rowId: "new", row: { id: "new", name: "Zed" } }]);
    // the insert moves rows, so the source reloads its blocks; the spare row returns once the last one lands again
    await waitFor(() => expect([spareRowShown(grid.state()), grid.state().data[TOTAL]]).toEqual([true, { id: "new", name: "Zed" }]), { timeout: 5000 });
  });

  it("keeps the cursor on the next spare row through the reload after the save", async () => {
    const grid = scrollSetup("counted", false, undefined);
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Zed"));
    act(() => grid.state().actions.commitEditing("Zed", { dx: 0, dy: 1 }));
    await waitFor(() => expect(grid.onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(grid.state().totalRowCount).toBe(TOTAL + 1), { timeout: 5000 });
    await grid.ready();
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    expect(grid.state().activeCell).toEqual({ row: TOTAL + 1, col: 0 });
  });

  it("reverts a refused insert and keeps the spare row", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = scrollSetup("counted", true);
    const { onSave } = grid;
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Zed"));
    act(() => grid.state().actions.commitEditing("Zed"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(grid.state().data.length).toBe(TOTAL));
    expect(grid.state().data.some((row) => (row as Row | undefined)?.id === "new")).toBe(false);
    expect(spareRowShown(grid.state())).toBe(true);
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Again"));
    expect(grid.state().editing?.coord).toEqual({ row: TOTAL, col: 0 });
  });
});

it("keeps an edit of a new last row when an older answer brings that row back", async () => {
  type Note = Row & { note: string };
  const noteColumns = defineColumns<Note>()([{ id: "name", header: "Name", accessorKey: "name" }, { id: "note", header: "Note", accessorKey: "note" }] as const);
  const first = [0, 1].map((index): Note => ({ ...rowAt(index), note: "" }));
  const added: Note = { id: "new", name: "", note: "" };
  const requests: { start: number; answer: (rows: Note[], totalRowCount: number) => Promise<void> }[] = [];
  let server!: UseDataGridServerRowsScrollResult<Note>;
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    useStoreProbe((s) => (store = s));
    return null;
  }
  function Harness() {
    server = useDataGridServerRows<Note>({
      mode: "scroll",
      loadDelayMs: 0,
      blockSize: 2,
      overscan: 0,
      fetchRows: ({ start }) => new Promise((resolve) => requests.push({ start, answer: (rows, totalRowCount) => act(async () => resolve({ rows, totalRowCount })) })),
      onSave: () => new Promise<void>(() => {}),
    });
    return (
      <DataGridProvider {...server.providerProps} columns={noteColumns}>
        <DataGridRoot>
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  const next = async (start: number) => {
    await waitFor(() => expect(requests.some((request) => request.start === start)).toBe(true));
    return requests.splice(requests.findIndex((request) => request.start === start), 1)[0]!;
  };
  const showRows = () => act(() => server.gridProps.onRenderedRowsChange?.({ start: 0, end: 3 }));
  const edit = (prev: Note, row: Note, columnId: "name" | "note") =>
    act(() => store.getState().actions.commitChange({ source: "edit", ops: [{ type: "update", rowId: "new", row, prev, cells: [{ columnId, value: row[columnId], prev: prev[columnId] }] }] }));

  await (await next(0)).answer(first, 2);
  showRows();
  act(() => store.getState().actions.commitChange({ source: "edit", ops: [{ type: "insert", index: 2, rowId: "new", row: added }] }));
  await (await next(0)).answer(first, 3);
  showRows();
  const older = await next(2);
  const named = { ...added, name: "1" };
  edit(added, named, "name");
  edit(named, { ...named, note: "2" }, "note");
  await older.answer([added], 3);
  await waitFor(() => expect(store.getState().data[2]).toEqual({ id: "new", name: "1", note: "2" }));
});

describe("the spare row of a pages source", () => {
  function pagesSetup(total: number) {
    const table = Array.from({ length: total }, (_, i) => rowAt(i));
    const onSave = vi.fn((change: DataChange<Row>): Promise<void> => {
      for (const op of change.ops) if (op.type === "insert") table.push(op.row);
      return Promise.resolve();
    });
    const fetchRows = async ({ start, end }: ServerRowsPageRequest): Promise<ServerRowsAnswer<Row>> => ({ rows: table.slice(start, end), totalRowCount: table.length });
    let created = 0;
    let server!: UseDataGridServerRowsResult<Row>;
    let store!: StoreApi<DataGridStoreState>;
    function Probe() {
      useStoreProbe((s) => (store = s));
      return null;
    }
    function Harness() {
      server = useDataGridServerRows<Row>({ getRowId: (r) => r.id, fetchRows, onSave, defaultPageSize: SIZE, pageSizeOptions: [SIZE] });
      return (
        <DataGridProvider {...server.providerProps} columns={columns} spareRow createRow={() => ({ id: `new${created++}`, name: "" })}>
          <DataGridRoot>
            <Probe />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Harness />);
    const toPage = async (page: number) => {
      await waitFor(() => expect(server.loading).toBe(false));
      act(() => server.pager.onPageChange(page));
      await waitFor(() => expect(server.loading).toBe(false));
      await waitFor(() => expect(store.getState().data).toBe(server.providerProps.data));
    };
    return { onSave, table, toPage, server: () => server, store: () => store };
  }

  it("shows on the last page only", async () => {
    const { toPage, store } = pagesSetup(TOTAL);
    await toPage(1);
    expect(spareRowShown(store().getState())).toBe(false);
    await toPage(3);
    expect(store().getState().data).toHaveLength(TOTAL - 2 * SIZE);
    expect(spareRowShown(store().getState())).toBe(true);
  });

  it("sends each click on the spare row to onSave as one insert", async () => {
    const { onSave, table, toPage, server, store } = pagesSetup(TOTAL);
    await toPage(3);
    for (const n of [1, 2]) {
      await waitFor(() => expect([server().loading, spareRowShown(store().getState())]).toEqual([false, true]));
      act(() => getInternalActions(store())._addSpareRow());
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(n));
    }
    expect(onSave.mock.calls.map(([change]) => change.ops)).toMatchObject([[{ type: "insert", rowId: "new0", row: { id: "new0", name: "" } }], [{ type: "insert", rowId: "new1", row: { id: "new1", name: "" } }]]);
    expect(table.slice(-2).map((row) => row.id)).toEqual(["new0", "new1"]);
  });

  it("saves a paste on a full last page once and keeps the cursor and the range inside the page", async () => {
    const { onSave, table, toPage, server, store } = pagesSetup(2 * SIZE);
    await toPage(2);
    act(() => store().getState().actions.selectCellAt({ row: SIZE, col: 0 }));

    act(() => pasteText(store().getState(), store().getState().actions, "x\ny\nz", undefined, store()));

    await waitFor(() => expect(server().totalRowCount).toBe(2 * SIZE + 3));
    await waitFor(() => expect(store().getState().data).toHaveLength(SIZE));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(table.slice(-3).map((row) => row.name)).toEqual(["x", "y", "z"]);
    const s = store().getState();
    expect(spareRowShown(s)).toBe(false);
    expect(s.activeCell === null || s.activeCell.row < SIZE).toBe(true);
    const range = s.selection.current?.range;
    expect(range ? range.y + range.height : 0).toBeLessThanOrEqual(SIZE);
  });
});

describe("the blank rows of a server source", () => {
  type Mode = "counted" | "cursor" | "pages";
  function setup(mode: Mode, refuse = false) {
    const table = Array.from({ length: TOTAL }, (_, i) => rowAt(i));
    const saved: DataChange<Row>[] = [];
    const onSave = (change: DataChange<Row>): Promise<void> => {
      saved.push(change);
      if (refuse) return Promise.reject(new Error("refused"));
      for (const op of change.ops) if (op.type === "insert") table.push(op.row);
      return Promise.resolve();
    };
    const answer = (start: number, end: number): ServerRowsAnswer<Row, number> => {
      const stop = Math.min(end, table.length);
      const page = table.slice(start, Math.max(start, stop));
      return mode === "cursor" ? { rows: page, hasMore: stop < table.length } : { rows: page, totalRowCount: table.length };
    };
    let created = 0;
    let store!: StoreApi<DataGridStoreState>;
    let load: (end: number, start: number) => void = () => {};
    let setPage: (page: number) => void = () => {};
    function Probe() {
      useStoreProbe((s) => (store = s));
      return null;
    }
    const provider = { columns, onSave, spareRow: "grow" as const, createRow: () => ({ id: `new${created++}`, name: "" }) };
    function Scroll() {
      const server = useDataGridServerRows<Row, number>({ mode: "scroll", loadDelayMs: 0, getRowId: (r) => r.id, fetchRows: ({ start, end }) => Promise.resolve(answer(start, end)), blockSize: SIZE, overscan: 0 });
      load = (end, start) => server.gridProps.onRenderedRowsChange?.({ start, end });
      return <DataGridProvider {...server.providerProps} {...provider}><DataGridRoot><Probe /></DataGridRoot></DataGridProvider>;
    }
    function Pages() {
      const server = useDataGridServerRows<Row>({ getRowId: (r) => r.id, fetchRows: ({ start, end }: ServerRowsPageRequest) => Promise.resolve({ rows: table.slice(start, end), totalRowCount: table.length }), defaultPageSize: SIZE, pageSizeOptions: [SIZE] });
      setPage = server.pager.onPageChange;
      return <DataGridProvider {...server.providerProps} {...provider}><DataGridRoot><Probe /></DataGridRoot></DataGridProvider>;
    }
    render(mode === "pages" ? <Pages /> : <Scroll />);
    const state = () => store.getState();
    return {
      table,
      saved,
      state,
      toEnd: async () => {
        await waitFor(() => expect(state().data.length).toBeGreaterThan(0));
        if (mode === "pages") act(() => setPage(Math.ceil(TOTAL / SIZE)));
        else for (let end = SIZE; end <= 2 * TOTAL && !spareRowShown(state()); end += SIZE) {
          act(() => load(Math.min(end, state().data.length), Math.max(0, end - SIZE)));
          await act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
        }
        await waitFor(() => expect(spareRowShown(state())).toBe(true));
      },
      type: (offset: number, text: string) => {
        const row = state().viewIndex.length + offset;
        act(() => state().actions.startEditingAt({ row, col: 0 }, text));
        act(() => state().actions.commitEditing(text));
      },
    };
  }

  it.each(["counted", "cursor", "pages"] as const)("a write into the third blank row of a %s source reaches onSave as one change of three inserts", async (mode) => {
    const grid = setup(mode);
    expect(spareRowShown(grid.state())).toBe(false);
    await grid.toEnd();
    grid.type(2, "x");
    await waitFor(() => expect(grid.saved).toHaveLength(1));
    expect(grid.saved[0]!.ops.map((op) => (op.type === "insert" ? op.row.name : null))).toEqual(["", "", "x"]);
    await waitFor(() => expect(grid.table.slice(TOTAL).map((row) => row.name)).toEqual(["", "", "x"]));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    const shown = grid.state().data.filter((row) => (row as Row | undefined)?.id.startsWith("new"));
    expect(shown.map((row) => (row as Row).name)).toEqual(["", "", "x"]);
  });

  it.each(["counted", "cursor", "pages"] as const)("a refused save of a %s source takes back the value and the empty rows above it", async (mode) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = setup(mode, true);
    await grid.toEnd();
    const before = grid.state().viewIndex.length;
    grid.type(2, "x");
    await waitFor(() => expect(grid.saved).toHaveLength(1));
    await waitFor(() => expect([grid.state().viewIndex.length, spareRowShown(grid.state())]).toEqual([before, true]));
  });

  it("the blank rows of a page fill it up to the page size", async () => {
    const grid = setup("pages");
    await grid.toEnd();
    await waitFor(() => expect(grid.state().viewIndex.length).toBe(TOTAL % SIZE));
    expect(lastCursorRow(grid.state())).toBe(SIZE - 1);
  });
});

describe("the blank columns of a server source", () => {
  type Wide = { id: string } & Record<string, string>;
  type Mode = "counted" | "cursor" | "pages";
  const wide = (id: string) => ({ id, header: id, accessorKey: id });

  /** A server that stores its columns, and only answers and saves those it knows. */
  function setup(mode: Mode, refuse = false) {
    const table = Array.from({ length: TOTAL }, (_, i): Wide => ({ id: `r${i}`, name: `Person ${i}` }));
    const known = ["name"];
    const seen: { columns: string[]; ops: string[] }[] = [];
    const only = (row: Wide): Wide => Object.assign({ id: row.id }, ...known.flatMap((id) => (row[id] === undefined ? [] : [{ [id]: row[id] }])));
    const onSave = async (change: DataChange<Wide>) => {
      seen.push({ columns: [...known], ops: change.ops.map((op) => op.type) });
      if (refuse) throw new Error("refused");
      for (const op of change.ops) {
        if (op.type === "insert") table.push(only(op.row));
        const at = table.findIndex((row) => row.id === op.rowId);
        if (op.type === "update" && at !== -1) table[at] = only(op.row);
      }
    };
    const page = (start: number, end: number) => table.slice(start, end).map((row) => ({ ...row }));
    let store!: StoreApi<DataGridStoreState>;
    let made = 0;
    function Probe() {
      useStoreProbe((s) => (store = s));
      return null;
    }
    function useSheet() {
      const [ids, setIds] = useState<string[]>([...known]);
      return {
        columns: ids.map(wide),
        onSave,
        spareRow: "grow" as const,
        spareColumn: "grow" as const,
        createRow: (): Wide => ({ id: `new${made++}` }),
        columnActions: {
          insert: async ({ index, count }: { index: number; count: number }) => {
            await Promise.resolve();
            known.splice(index, 0, ...Array.from({ length: count }, (_, i) => `c${known.length + i}`));
            setIds([...known]);
          },
        },
      };
    }
    function Scroll() {
      const sheet = useSheet();
      const server = useDataGridServerRows<Wide, number>({ mode: "scroll", loadDelayMs: 0, getRowId: (r) => r.id, blockSize: 100, fetchRows: async ({ start, end }) => (mode === "cursor" ? { rows: page(start, end), hasMore: end < table.length } : { rows: page(start, end), totalRowCount: table.length }) });
      return <DataGridProvider {...server.providerProps} {...sheet}><DataGridRoot><Probe /></DataGridRoot></DataGridProvider>;
    }
    function Pages() {
      const sheet = useSheet();
      const server = useDataGridServerRows<Wide>({ getRowId: (r) => r.id, fetchRows: async ({ start, end }) => ({ rows: page(start, end), totalRowCount: table.length }), defaultPageSize: 50, pageSizeOptions: [50] });
      return <DataGridProvider {...server.providerProps} {...sheet}><DataGridRoot><Probe /></DataGridRoot></DataGridProvider>;
    }
    render(mode === "pages" ? <Pages /> : <Scroll />);
    const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    return {
      table,
      seen,
      settle,
      state: () => store.getState(),
      type: async (row: number, column: number, text: string) => {
        act(() => store.getState().actions.startEditingAt({ row, col: column }, text));
        act(() => getInternalActions(store)._commitBlankEdit(text));
        await settle();
        await settle();
      },
    };
  }

  it.each(["counted", "cursor", "pages"] as const)("a text beside a row of a %s source is saved after its column, and the reload keeps it", async (mode) => {
    const grid = setup(mode);
    await waitFor(() => expect(grid.state().viewIndex.length).toBe(TOTAL));
    await grid.type(3, 2, "x");
    expect(grid.seen).toEqual([{ columns: ["name", "c1", "c2"], ops: ["update"] }]);
    expect([grid.table[3]?.["c2"], (grid.state().data[3] as Wide)["c2"]]).toEqual(["x", "x"]);
  });

  it.each(["counted", "cursor", "pages"] as const)("a text in a blank row and column of a %s source is one save", async (mode) => {
    const grid = setup(mode);
    await waitFor(() => expect(grid.state().viewIndex.length).toBe(TOTAL));
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    await grid.type(TOTAL + 1, 1, "x");
    expect(grid.seen).toEqual([{ columns: ["name", "c1"], ops: ["insert", "insert"] }]);
    expect(grid.table.slice(TOTAL).map((row) => row["c1"])).toEqual([undefined, "x"]);
    expect((grid.state().data.find((row) => (row as Wide).id === "new1") as Wide)["c1"]).toBe("x");
  });

  it("a refused save takes the text back and keeps the column", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = setup("counted", true);
    await waitFor(() => expect(grid.state().viewIndex.length).toBe(TOTAL));
    await grid.type(3, 1, "x");
    expect([(grid.state().data[3] as Wide)["c1"], grid.state().columns.map((column) => column.id)]).toEqual([undefined, ["name", "c1"]]);
  });
});
