import { act, cleanup, render, waitFor } from "@testing-library/react";
import fc from "fast-check";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";
import { pasteText } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { DataGridProvider, DataGridRoot, type ColumnDef, type ColumnInsertAt, type DataChange, type DataGridProviderProps } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

afterEach(cleanup);

type Row = { id: string } & Record<string, string>;
type Col = ColumnDef<Row, unknown>;
const col = (id: string): Col => ({ id, header: id, accessorKey: id });

type Options = {
  extra?: Partial<Pick<DataGridProviderProps<Row>, "onSave" | "enablePasteNewColumns" | "spareColumn">>;
  insert?: () => void | Promise<void>;
  remove?: "throws" | "none";
  /** The app gives a column that comes back a fresh id. */
  freshIds?: boolean;
  /** The app places a new column right of `anchorColumnId`, not at `index`. */
  byAnchor?: boolean;
  validate?: () => string;
};

function mount({ extra = {}, insert, remove, freshIds = false, byAnchor = false, validate }: Options = {}) {
  const inserts: ColumnInsertAt<Row>[] = [];
  const changes: DataChange<Row>[] = [];
  let store!: StoreApi<DataGridStoreState>;
  let history!: UseDataGridHistoryResult<Row>;
  let columnSeq = 0;
  let rowSeq = 0;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  function App() {
    const [columns, setColumns] = useState<Col[]>([col("a"), col("b")]);
    const [data, setData] = useState<readonly Row[]>([{ id: "r0", a: "a0", b: "b0" }, { id: "r1", a: "a1", b: "b1" }]);
    const result = useDataGridHistory<Row>();
    history = result;
    return (
      <DataGridProvider<Row>
        data={data}
        columns={columns}
        getRowId={(row) => row.id}
        plugins={[result.plugin]}
        spareRow="grow"
        spareColumn="grow"
        createRow={() => ({ id: `new${rowSeq++}` })}
        columnActions={{
          insert: async (at) => {
            inserts.push(at);
            await insert?.();
            const added = at.column && !freshIds ? [at.column] : Array.from({ length: at.count }, (): Col => ({ ...col(`n${columnSeq++}`), ...(validate && { validate }) }));
            setColumns((prev) => prev.toSpliced(byAnchor ? prev.findIndex(({ id }) => id === at.anchorColumnId) + 1 : at.index, 0, ...added));
          },
          ...(remove === "none"
            ? {}
            : {
                remove: (ids) => {
                  if (remove === "throws") throw new Error("no");
                  setColumns((prev) => prev.filter((column) => !ids.includes(column.id)));
                },
              }),
        }}
        onDataChange={(next, change) => {
          changes.push(change);
          setData(next);
        }}
        {...extra}
      >
        <DataGridRoot aria-label="Sheet">
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<App />);
  const get = () => store.getState();
  const quiet = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const settle = async () => {
    for (let i = 0; i < 12; i++) await quiet();
  };
  return {
    inserts,
    changes,
    get,
    settle,
    history: () => history,
    /** The shown cells by position, so a column that comes back under a new id compares equal. */
    sheet: () => get().viewIndex.map((index) => get().visibleColumns.map((column) => (get().data[index] as Row)[column.id] ?? "")),
    type: async (row: number, column: number, text: string) => {
      act(() => get().actions.startEditingAt({ row, col: column }, text));
      if (get().blankEdit) act(() => getInternalActions(store)._commitBlankEdit(text));
      else act(() => get().actions.commitEditing(text));
      await settle();
    },
    paste: async (row: number, column: number, text: string) => {
      act(() => get().actions.selectCellAt({ row, col: column }));
      act(() => void pasteText(get(), get().actions, text, undefined, store));
      await settle();
    },
    undo: async () => {
      act(() => history.undo());
      await settle();
    },
    redo: async () => {
      act(() => history.redo());
      await settle();
    },
  };
}

const start = [["a0", "b0"], ["a1", "b1"]];

describe("a write past the last column is one undo step", () => {
  it.each([false, true])("undo takes back the value, the rows and the columns, redo brings them back (fresh column ids: %s)", async (freshIds) => {
    const grid = mount({ freshIds });
    await grid.type(3, 3, "x");
    const written = [["a0", "b0", "", ""], ["a1", "b1", "", ""], ["", "", "", ""], ["", "", "", "x"]];
    expect([grid.sheet(), grid.changes.length, grid.inserts.map(({ count }) => count)]).toEqual([written, 1, [2]]);
    await grid.undo();
    expect([grid.sheet(), grid.history().canUndo]).toEqual([start, false]);
    await grid.redo();
    expect([grid.sheet(), grid.history().canRedo]).toEqual([written, false]);
  });

  it.each([false, true])("redo keeps the order of the columns when the app places them by anchor (fresh column ids: %s)", async (freshIds) => {
    const grid = mount({ freshIds, byAnchor: true });
    await grid.paste(0, 2, "1\t2\t3");
    const written = [["a0", "b0", "1", "2", "3"], ["a1", "b1", "", "", ""]];
    expect(grid.sheet()).toEqual(written);
    await grid.undo();
    await grid.redo();
    expect(grid.sheet()).toEqual(written);
  });

  it("an older step stays its own", async () => {
    const grid = mount();
    await grid.type(0, 0, "first");
    await grid.type(0, 2, "x");
    await grid.undo();
    expect(grid.sheet()).toEqual([["first", "b0"], ["a1", "b1"]]);
    await grid.undo();
    expect(grid.sheet()).toEqual(start);
  });

  it("a refused save takes back the value, and the next undo removes the column", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount({ extra: { onSave: () => Promise.reject(new Error("no")) } });
    await grid.type(0, 3, "x");
    expect(grid.sheet()).toEqual([["a0", "b0", "", ""], ["a1", "b1", "", ""]]);
    await grid.undo();
    expect(grid.sheet()).toEqual(start);
  });

  it.each(["throws", "none"] as const)("without a working remove (%s), undo still takes back the value", async (remove) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount({ remove });
    await grid.type(0, 2, "x");
    await grid.undo();
    expect(grid.sheet()).toEqual([["a0", "b0", ""], ["a1", "b1", ""]]);
  });
});

describe("the step of a write past the last column", () => {
  it("survives a row id that the server swaps", async () => {
    const grid = mount();
    await grid.type(2, 2, "x");
    act(() => grid.get().actions.replaceRowId("new0", { ...(grid.get().data[2] as Row), id: "server0" }));
    const written = grid.sheet();
    await grid.undo();
    expect(grid.sheet()).toEqual(start);
    await grid.redo();
    expect(grid.sheet()).toEqual(written);
  });

  it("does not take in a row that the user adds after a refused value", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount({ validate: () => "no" });
    await grid.type(0, 2, "x");
    act(() => grid.get().actions.cancelEditing());
    await grid.type(2, 0, "row");
    await grid.undo();
    expect(grid.sheet()).toEqual([["a0", "b0", ""], ["a1", "b1", ""]]);
  });

  it("waits for a slow redo before the next text asks for a column", async () => {
    const waits: (() => void)[] = [];
    let slow = false;
    const grid = mount({ insert: () => (slow ? new Promise<void>((resolve) => waits.push(resolve)) : undefined) });
    await grid.type(0, 2, "x");
    await grid.undo();
    slow = true;
    act(() => grid.history().redo());
    await grid.type(0, 3, "y");
    while (waits.length > 0) {
      await act(async () => waits.shift()?.());
      await grid.settle();
    }
    expect(grid.sheet()[0]).toEqual(["a0", "b0", "x", "y"]);
  });
});

describe("a paste past the last column", () => {
  it("adds the missing columns with one insert and writes every value as one change and one undo step", async () => {
    const grid = mount();
    await grid.paste(1, 1, "1\t2\t3\n4\t5\t6");
    expect(grid.sheet()).toEqual([["a0", "b0", "", ""], ["a1", "1", "2", "3"], ["", "4", "5", "6"]]);
    expect([grid.inserts.map(({ index, count }) => [index, count]), grid.changes.map(({ source }) => source)]).toEqual([[[2, 2]], ["paste"]]);
    await grid.undo();
    expect(grid.sheet()).toEqual(start);
  });

  it("into a blank column fills the columns before it with nothing", async () => {
    const grid = mount();
    await grid.paste(0, 3, "x\ty");
    expect(grid.sheet()).toEqual([["a0", "b0", "", "x", "y"], ["a1", "b1", "", "", ""]]);
  });

  it("does not ask for columns that are empty in every row", async () => {
    const grid = mount();
    await grid.paste(0, 1, "1\t2\t\t\n3\t\t\t");
    expect([grid.inserts.map(({ count }) => count), grid.sheet()]).toEqual([[1], [["a0", "1", "2"], ["a1", "3", ""]]]);
  });

  it("changes nothing when the app refuses the columns", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = mount({ insert: () => Promise.reject(new Error("no")) });
    await grid.paste(1, 1, "1\t2\n3\t4");
    expect([grid.sheet(), grid.changes]).toEqual([start, []]);
  });

  it.each([
    ["enablePasteNewColumns={false}", { enablePasteNewColumns: false }],
    ["no spareColumn", { spareColumn: undefined }],
  ])("is cut at the last column with %s", async (_name, extra) => {
    const grid = mount({ extra });
    await grid.paste(0, 1, "1\t2\t3");
    expect([grid.inserts, grid.sheet()]).toEqual([[], [["a0", "1"], ["a1", "b1"]]]);
  });
});

it("undoing every write restores the first sheet, and redoing restores the last", { timeout: 60_000 }, async () => {
  const cell = fc.record({ row: fc.integer({ min: 0, max: 5 }), column: fc.integer({ min: 0, max: 5 }), paste: fc.boolean() });
  await fc.assert(
    fc.asyncProperty(fc.array(cell, { minLength: 1, maxLength: 4 }), async (writes) => {
      const grid = mount();
      for (const [i, { row, column, paste }] of writes.entries()) await (paste ? grid.paste(row, column, `p${i}\tq${i}\nr${i}\ts${i}`) : grid.type(row, column, `t${i}`));
      const last = grid.sheet();
      expect(grid.changes).toHaveLength(writes.length);
      for (const _ of writes) await grid.undo();
      expect([grid.sheet(), grid.history().canUndo]).toEqual([start, false]);
      for (const _ of writes) await grid.redo();
      await waitFor(() => expect(grid.sheet()).toEqual(last));
      cleanup();
    }),
    { numRuns: 25 },
  );
});
