import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataGridColumnActions, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

type Row = { id: string; a?: string; b?: string; c?: string };
type Col = ColumnDef<Row, unknown>;
const col = (id: string): Col => ({ id, header: id.toUpperCase(), accessorKey: id as keyof Row });
const startRows: Row[] = [
  { id: "1", a: "a1", b: "b1", c: "c1" },
  { id: "2", a: "a2", b: "b2", c: "c2" },
];

const rowIdOf = (row: Row) => row.id;

type Calls = { insert: unknown[][]; rename: unknown[][]; remove: unknown[][]; move: unknown[][] };

/** An app that owns `columns` and `data`: a remove also drops the column's values from the rows. */
type Pending = { resolve: () => void; reject: (error: Error) => void };

function mount(opts: { failRenameAfter?: number; onBeforeDeleteColumns?: () => boolean; only?: (keyof DataGridColumnActions<Row>)[]; asyncRename?: Pending[]; gateTimeoutMs?: number; getRowId?: (row: Row) => string; rows?: Row[]; insertGate?: (call: number) => Promise<void>; skipInsert?: () => boolean; freshIds?: boolean; firstColumn?: Col } = {}) {
  const calls: Calls = { insert: [], rename: [], remove: [], move: [] };
  const onError = vi.fn<(event: GridErrorEvent) => void>();
  const ref: { store: StoreApi<DataGridStoreState> | null; history: UseDataGridHistoryResult<Row> | null; rows: Row[]; columns: Col[] } = { store: null, history: null, rows: opts.rows ?? startRows, columns: [] };
  let next = 0;
  function App() {
    const [columns, setColumns] = useState<Col[]>([opts.firstColumn ?? col("a"), col("b"), col("c")]);
    const [rows, setRows] = useState<Row[]>(opts.rows ?? startRows);
    const history = useDataGridHistory<Row>();
    ref.history = history;
    ref.rows = rows;
    ref.columns = columns;
    const actions: DataGridColumnActions<Row> = {
      insert: (at) => {
        calls.insert.push([at]);
        if (opts.skipInsert?.()) return;
        const added = at.column && !opts.freshIds ? at.column : col(`n${next++}`);
        const apply = () => setColumns((cs) => [...cs.slice(0, at.index), added, ...cs.slice(at.index)]);
        return opts.insertGate ? opts.insertGate(calls.insert.length).then(apply) : apply();
      },
      rename: (id, title) => {
        calls.rename.push([id, title]);
        if (opts.failRenameAfter !== undefined && calls.rename.length > opts.failRenameAfter) throw new Error("rename failed");
        const apply = () => setColumns((cs) => cs.map((c) => (c.id === id ? { ...c, header: title } : c)));
        if (!opts.asyncRename) return apply();
        return new Promise<void>((resolve, reject) => opts.asyncRename!.push({ resolve: () => (apply(), resolve()), reject }));
      },
      remove: (ids) => {
        calls.remove.push([ids]);
        setColumns((cs) => cs.filter((c) => !ids.includes(c.id)));
        setRows((rs) => rs.map((r) => Object.fromEntries(Object.entries(r).filter(([key]) => !ids.includes(key))) as Row));
      },
      move: (id, toIndex) => {
        calls.move.push([id, toIndex]);
        setColumns((cs) => {
          const moved = cs.find((c) => c.id === id)!;
          const rest = cs.filter((c) => c.id !== id);
          return [...rest.slice(0, toIndex), moved, ...rest.slice(toIndex)];
        });
      },
    };
    const only = opts.only;
    const columnActions = only ? Object.fromEntries(Object.entries(actions).filter(([key]) => only.includes(key as keyof DataGridColumnActions<Row>))) : actions;
    return (
      <DataGridProvider columns={columns} data={rows} onDataChange={(nextRows) => setRows([...nextRows])} getRowId={opts.getRowId ?? rowIdOf} gateTimeoutMs={opts.gateTimeoutMs} columnActions={columnActions} onBeforeDeleteColumns={opts.onBeforeDeleteColumns} onError={onError} plugins={[history.plugin]}>
        <DataGridRoot>
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  function Probe() {
    ref.store = useDataGridRawStore();
    return null;
  }
  render(<App />);
  const internal = () => getInternalActions(ref.store!);
  const ids = () => ref.columns.map((c) => c.id);
  const titles = () => ref.columns.map((c) => c.header);
  const step = async (run: () => void) => {
    await act(async () => run());
    await act(async () => {});
  };
  return { calls, onError, ref, internal, ids, titles, step };
}

describe("column actions in useDataGridHistory", () => {
  it("undoes and redoes a rename through rename", async () => {
    const t = mount();
    await t.step(() => t.internal()._renameColumn("b", "Total"));
    expect(t.titles()).toEqual(["A", "Total", "C"]);
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.redo());
    expect(t.calls.rename).toEqual([["b", "Total"], ["b", "B"], ["b", "Total"]]);
    expect(t.titles()).toEqual(["A", "Total", "C"]);
  });

  it("undoes and redoes a move through move", async () => {
    const t = mount();
    await t.step(() => t.ref.store!.getState().actions.setColumnOrder("a", "c", "after"));
    expect(t.ids()).toEqual(["b", "c", "a"]);
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "b", "c"]);
    await t.step(() => t.ref.history!.redo());
    expect(t.calls.move).toEqual([["a", 2], ["a", 0], ["a", 2]]);
    expect(t.ids()).toEqual(["b", "c", "a"]);
  });

  it("undoes an insert through remove, and a redone insert's new id is the one the next undo removes", async () => {
    const onBeforeDeleteColumns = vi.fn(() => true);
    const t = mount({ onBeforeDeleteColumns, freshIds: true });
    await t.step(() => t.internal()._insertColumn("a", "right"));
    expect(t.ids()).toEqual(["a", "n0", "b", "c"]);
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "b", "c"]);
    await t.step(() => t.ref.history!.redo());
    expect(t.ids()).toEqual(["a", "n1", "b", "c"]);
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.remove).toEqual([[["n0"]], [["n1"]]]);
    expect(t.ids()).toEqual(["a", "b", "c"]);
    // undo and redo skip the delete confirm
    expect(onBeforeDeleteColumns).not.toHaveBeenCalled();
  });

  it("undoes a remove through insert with the kept definition, and writes the kept values back", async () => {
    const t = mount();
    await t.step(() => t.internal()._removeColumns(["b"]));
    expect(t.ids()).toEqual(["a", "c"]);
    expect(t.ref.rows.map((r) => r.b)).toEqual([undefined, undefined]);
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.insert).toEqual([[{ index: 1, side: "left", anchorColumnId: "c", count: 1, column: expect.objectContaining({ id: "b" }) }]]);
    expect(t.ids()).toEqual(["a", "b", "c"]);
    await waitFor(() => expect(t.ref.rows.map((r) => r.b)).toEqual(["b1", "b2"]));
    await t.step(() => t.ref.history!.redo());
    expect(t.ids()).toEqual(["a", "c"]);
  });

  it("undoes a remove of two columns with the place and the values of both", async () => {
    const t = mount();
    await t.step(() => t.internal()._removeColumns(["a", "b"]));
    expect(t.ids()).toEqual(["c"]);
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.insert.map(([at]) => at)).toMatchObject([{ index: 0, anchorColumnId: "c" }, { index: 1, anchorColumnId: "c" }]);
    expect(t.ids()).toEqual(["a", "b", "c"]);
    await waitFor(() => expect(t.ref.rows).toEqual(startRows));
  });

  it("goes on with the missing column when the undo of a two-column remove failed halfway", async () => {
    const t = mount({ insertGate: (call) => (call === 2 ? Promise.reject(new Error("offline")) : Promise.resolve()) });
    await t.step(() => t.internal()._removeColumns(["a", "b"]));
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "c"]);
    expect(t.ref.history!.historySize).toBe(1);
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "b", "c"]);
    expect(t.calls.insert).toHaveLength(3);
    await waitFor(() => expect(t.ref.rows).toEqual(startRows));
  });

  it("reads each row id a fixed number of times when it writes the kept values back", async () => {
    const getRowId = vi.fn(rowIdOf);
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: `${i}`, a: `a${i}`, b: `b${i}` }));
    const t = mount({ getRowId, rows });
    await t.step(() => t.internal()._removeColumns(["b"]));
    getRowId.mockClear();
    await t.step(() => t.ref.history!.undo());
    await waitFor(() => expect(t.ref.rows[399]!.b).toBe("b399"));
    expect(getRowId.mock.calls.length).toBeLessThan(rows.length * 40);
  });

  it("ends a replay whose callback never settles at gateTimeoutMs, so undo works again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pending: Pending[] = [];
    const t = mount({ asyncRename: pending, gateTimeoutMs: 20 });
    await t.step(() => t.internal()._renameColumn("a", "First"));
    await t.step(() => pending.shift()!.resolve());
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.rename).toHaveLength(2);
    await act(() => vi.advanceTimersByTimeAsync(20));
    expect(t.ref.history!.historySize).toBe(1);
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.rename).toHaveLength(3);
  });

  it("stops an undo of two columns whose insert shows none after 5 seconds, so undo works again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let held = true;
    const t = mount({ skipInsert: () => held });
    await t.step(() => t.internal()._removeColumns(["a", "b"]));
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.insert).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(t.ref.history!.historySize).toBe(1);
    held = false;
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "b", "c"]);
  });

  it("records each of two quick inserts once: the second waits for the first", async () => {
    const answers: (() => void)[] = [];
    const t = mount({ insertGate: () => new Promise<void>((resolve) => answers.push(resolve)) });
    await t.step(() => t.internal()._insertColumn("c", "right"));
    await t.step(() => t.internal()._insertColumn("c", "right"));
    expect(t.calls.insert).toHaveLength(1);
    await t.step(() => answers[0]!());
    expect(t.ref.history!.historySize).toBe(1);
    await t.step(() => t.internal()._insertColumn("c", "right"));
    expect(t.calls.insert).toHaveLength(2);
  });

  it("redoes an inserted column with the definition it showed, so a row made in it keeps its value", async () => {
    const t = mount();
    await t.step(() => t.internal()._insertColumn("c", "right"));
    await t.step(() => t.ref.store!.getState().actions.commitChange({ ops: [{ type: "insert", rowId: "3", row: { id: "3", n0: "x" }, index: 2 }], source: "edit" }));
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "b", "c"]);
    await t.step(() => t.ref.history!.redo());
    await t.step(() => t.ref.history!.redo());
    expect(t.calls.insert.at(-1)).toMatchObject([{ index: 3, side: "right", anchorColumnId: "c", column: { id: "n0" } }]);
    expect(t.ids()).toEqual(["a", "b", "c", "n0"]);
    expect(t.ref.rows[2]).toEqual({ id: "3", n0: "x" });
  });

  it("redoes a typed value into an inserted column that came back under a new id", async () => {
    const t = mount({ freshIds: true });
    await t.step(() => t.internal()._insertColumn("c", "right"));
    await t.step(() => t.ref.store!.getState().actions.updateCells([{ rowId: "1", columnId: "n0", value: "x" }], { source: "edit" }));
    expect(t.ref.history!.historySize).toBe(2);
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.redo());
    await t.step(() => t.ref.history!.redo());
    expect(t.ids()).toEqual(["a", "b", "c", "n1"]);
    expect(t.ref.rows[0]).toMatchObject({ n1: "x" });
  });

  it("starts a rename from headerText, and undo puts it back", async () => {
    const t = mount({ firstColumn: { ...col("a"), header: null, headerText: "Unit price" } });
    await t.step(() => t.internal()._renameColumn("a", "Price"));
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.rename).toEqual([["a", "Price"], ["a", "Unit price"]]);
  });

  it("drops an entry whose inverse callback is not set, so older entries still undo", async () => {
    const t = mount({ only: ["insert"] });
    const row = t.ref.rows[0]!;
    await t.step(() => t.ref.store!.getState().actions.commitChange({ ops: [{ type: "update", rowId: "1", row: { ...row, a: "edited" }, prev: row }], source: "edit" }));
    await t.step(() => t.internal()._insertColumn("a", "right"));
    expect(t.ref.history!.historySize).toBe(2);
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.undo());
    expect(t.ref.rows[0]!.a).toBe("a1");
    expect(t.calls.remove).toEqual([]);
  });

  it("holds the stacks while an async replay runs, and keeps the entry when it rejects", async () => {
    const pending: Pending[] = [];
    const t = mount({ asyncRename: pending });
    await t.step(() => t.internal()._renameColumn("a", "First"));
    await t.step(() => pending.shift()!.resolve());
    await t.step(() => t.internal()._renameColumn("b", "Second"));
    await t.step(() => pending.shift()!.resolve());
    expect(t.ref.history!.historySize).toBe(2);
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.rename.slice(2)).toEqual([["b", "B"]]);
    await t.step(() => pending.shift()!.reject(new Error("offline")));
    expect(t.onError).toHaveBeenCalledWith(expect.objectContaining({ code: "column-action-failed" }));
    expect(t.ref.history!.historySize).toBe(2);
    expect(t.ref.history!.canRedo).toBe(false);
    await t.step(() => t.ref.history!.undo());
    expect(t.calls.rename.slice(3)).toEqual([["b", "B"]]);
  });

  it("follows the new id of a redone insert in every later entry", async () => {
    const t = mount({ freshIds: true });
    await t.step(() => t.internal()._insertColumn("a", "right"));
    await t.step(() => t.internal()._removeColumns(["n0"]));
    await t.step(() => t.ref.history!.undo());
    await t.step(() => t.ref.history!.undo());
    expect(t.ids()).toEqual(["a", "b", "c"]);
    await t.step(() => t.ref.history!.redo());
    expect(t.ids()).toEqual(["a", "n2", "b", "c"]);
    await t.step(() => t.ref.history!.redo());
    expect(t.calls.remove.at(-1)).toEqual([["n2"]]);
    expect(t.ids()).toEqual(["a", "b", "c"]);
  });

  it("keeps the entry when the undo callback fails", async () => {
    const t = mount({ failRenameAfter: 1 });
    await t.step(() => t.internal()._renameColumn("a", "First"));
    await t.step(() => t.ref.history!.undo());
    expect(t.onError).toHaveBeenCalledWith(expect.objectContaining({ code: "column-action-failed", columnId: "a" }));
    expect(t.ref.history!.canUndo).toBe(true);
    expect(t.ref.history!.canRedo).toBe(false);
  });
});
