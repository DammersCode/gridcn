import fc from "fast-check";
import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataGridColumnActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

afterEach(cleanup);

type Row = { id: string } & Record<string, string>;
type Col = ColumnDef<Row, unknown>;
const col = (id: string): Col => ({ id, header: id.toUpperCase(), accessorKey: id });
const startColumns = [col("a"), col("b"), col("c")];
const startRows: Row[] = [
  { id: "1", a: "a1", b: "b1", c: "c1" },
  { id: "2", a: "a2", b: "b2", c: "c2" },
];

type Command =
  | { kind: "insert"; at: number; side: "left" | "right" }
  | { kind: "rename"; at: number; title: string }
  | { kind: "remove"; at: number }
  | { kind: "move"; at: number; to: number }
  | { kind: "spare"; text: string };

const command: fc.Arbitrary<Command> = fc.oneof(
  fc.record({ kind: fc.constant("insert" as const), at: fc.nat(9), side: fc.constantFrom("left" as const, "right" as const) }),
  fc.record({ kind: fc.constant("rename" as const), at: fc.nat(9), title: fc.stringMatching(/^[A-Z][a-z]{0,5}$/) }),
  fc.record({ kind: fc.constant("remove" as const), at: fc.nat(9) }),
  fc.record({ kind: fc.constant("move" as const), at: fc.nat(9), to: fc.nat(9) }),
  fc.record({ kind: fc.constant("spare" as const), text: fc.stringMatching(/^[a-z]{1,4}$/) }),
);

/** An app that owns `columns` and `data`, with a spare row and the history add-on. */
function mount() {
  const ref: { store: StoreApi<DataGridStoreState> | null; history: UseDataGridHistoryResult<Row> | null; rows: Row[]; columns: Col[] } = { store: null, history: null, rows: startRows, columns: startColumns };
  let nextColumn = 0;
  let nextRow = 0;
  function App() {
    const [columns, setColumns] = useState<Col[]>(startColumns);
    const [rows, setRows] = useState<Row[]>(startRows);
    const history = useDataGridHistory<Row>();
    ref.history = history;
    ref.rows = rows;
    ref.columns = columns;
    const actions: DataGridColumnActions<Row> = {
      insert: (at) => setColumns((cs) => cs.toSpliced(at.index, 0, at.column ?? col(`n${nextColumn++}`))),
      rename: (id, title) => setColumns((cs) => cs.map((c) => (c.id === id ? { ...c, header: title } : c))),
      remove: (ids) => {
        setColumns((cs) => cs.filter((c) => !ids.includes(c.id)));
        setRows((rs) => rs.map((r) => Object.fromEntries(Object.entries(r).filter(([key]) => !ids.includes(key))) as Row));
      },
      move: (id, toIndex) =>
        setColumns((cs) => {
          const moved = cs.find((c) => c.id === id)!;
          return cs.filter((c) => c.id !== id).toSpliced(toIndex, 0, moved);
        }),
    };
    return (
      <DataGridProvider columns={columns} data={rows} onDataChange={(next) => setRows([...next])} getRowId={(r: Row) => r.id} columnActions={actions} spareRow createRow={(): Row => ({ id: `s${nextRow++}` })} plugins={[history.plugin]}>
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
  const step = async (run: () => void) => {
    await act(async () => run());
    await act(async () => {});
  };
  const run = async (c: Command) => {
    const ids = ref.columns.map((x) => x.id);
    const id = ids[c.kind === "spare" ? 0 : c.at % ids.length]!;
    const internal = getInternalActions(ref.store!);
    const actions = ref.store!.getState().actions;
    if (c.kind === "insert") return step(() => internal._insertColumn(id, c.side));
    if (c.kind === "rename") return step(() => internal._renameColumn(id, c.title));
    // the last column stays, so the spare row keeps a cell to type into
    if (c.kind === "remove") return ids.length > 1 ? step(() => internal._removeColumns([id])) : undefined;
    if (c.kind === "move") return step(() => actions.setColumnOrder(id, ids[c.to % ids.length]!, "after"));
    await step(() => actions.startEditingAt({ row: ref.rows.length, col: 0 }, c.text));
    await step(() => actions.commitEditing(c.text));
  };
  return { ref, run, step };
}

describe("undo after clicks on the spare row", () => {
  it("takes one undo step per added row, and n undos restore the data", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), async (n) => {
        const t = mount();
        for (let i = 0; i < n; i++) await t.step(() => getInternalActions(t.ref.store!)._addSpareRow());
        expect(t.ref.rows.map((r) => r.id)).toEqual(["1", "2", ...Array.from({ length: n }, (_, i) => `s${i}`)]);
        for (let i = 0; i < n; i++) await t.step(() => t.ref.history!.undo());
        expect(t.ref.rows).toEqual(startRows);
        expect(t.ref.history!.canUndo).toBe(false);
        cleanup();
      }),
      { seed: 20261219, numRuns: 12 },
    );
  });
});

describe("undo after column actions and spare-row inserts", () => {
  it("restores the columns and the data", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(command, { minLength: 1, maxLength: 8 }), async (commands) => {
        const t = mount();
        for (const c of commands) await t.run(c);
        if (commands.some((c) => c.kind === "insert" || c.kind === "spare")) expect(t.ref.history!.historySize).toBeGreaterThan(0);
        for (let i = 0; i < 40 && t.ref.history!.canUndo; i++) await t.step(() => t.ref.history!.undo());
        expect(t.ref.columns.map((c) => [c.id, c.header])).toEqual(startColumns.map((c) => [c.id, c.header]));
        expect(t.ref.rows).toEqual(startRows);
        cleanup();
      }),
      { seed: 20261217, numRuns: 40 },
    );
  });
});
