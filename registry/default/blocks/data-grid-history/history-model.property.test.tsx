import { act, cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string; qty: number | null };
type Cell = "name" | "qty";

const RUNS = { seed: 20261206, numRuns: 100 };
const COLUMN_IDS: readonly Cell[] = ["name", "qty"];
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];
const EMPTY: Record<Cell, Row[Cell]> = { name: "", qty: null };

type Step =
  | { kind: "edit" | "paste" | "fill"; row: number; col: number; text: string; qty: number | null }
  | { kind: "clear"; row: number; col: number; row2: number; col2: number }
  | { kind: "insert"; row: number; position: "above" | "below" }
  | { kind: "delete" | "duplicate"; row: number }
  | { kind: "move"; row: number; to: number }
  | { kind: "undo" }
  | { kind: "redo" };

const pos = fc.nat({ max: 1000 });
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constantFrom("edit" as const, "paste" as const, "fill" as const), row: pos, col: fc.nat({ max: 1 }), text: fc.string({ maxLength: 6 }), qty: fc.option(fc.integer({ min: -99, max: 99 }), { nil: null }) }),
  fc.record({ kind: fc.constant("clear" as const), row: pos, col: fc.nat({ max: 1 }), row2: pos, col2: fc.nat({ max: 1 }) }),
  fc.record({ kind: fc.constant("insert" as const), row: pos, position: fc.constantFrom("above" as const, "below" as const) }),
  fc.record({ kind: fc.constantFrom("delete" as const, "duplicate" as const), row: pos }),
  fc.record({ kind: fc.constant("move" as const), row: pos, to: pos }),
  fc.record({ kind: fc.constantFrom("undo" as const, "redo" as const) }),
);
const startArb = fc.array(fc.record({ name: fc.string({ maxLength: 4 }), qty: fc.option(fc.integer({ min: -9, max: 9 }), { nil: null }) }), { minLength: 1, maxLength: 6 }).map((rows) =>
  rows.map((row, i): Row => ({ id: `s${i}`, ...row })),
);

function mount(start: readonly Row[]) {
  let history: UseDataGridHistoryResult<Row> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;
  let nextId = 0;
  function Capture() {
    store = useDataGridStoreApi();
    return null;
  }
  function Harness() {
    const h = useDataGridHistory<Row>({ capacity: 10_000 });
    history = h;
    return (
      <DataGridProvider
        defaultData={start}
        columns={columns}
        getRowId={(row: Row) => row.id}
        plugins={[h.plugin]}
        createRow={() => ({ id: `n${nextId++}`, name: "", qty: null })}
        duplicateRow={(row: Row) => ({ ...row, id: `n${nextId++}` })}
      >
        <DataGridRoot>
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  return { history: () => history!, store: () => store!, peekId: () => `n${nextId}` };
}

function valueOf(step: { col: number; text: string; qty: number | null }): [Cell, Row[Cell]] {
  const column = COLUMN_IDS[step.col]!;
  return [column, column === "name" ? step.text : step.qty];
}

/** Applies a write `step` to the grid and to `model`; returns the model after the step. */
function run(grid: ReturnType<typeof mount>, model: Row[], step: Exclude<Step, { kind: "undo" } | { kind: "redo" }>): Row[] {
  const actions = grid.store().getState().actions;
  const at = step.row % model.length;
  const target = model[at]!;
  switch (step.kind) {
    case "edit":
    case "paste":
    case "fill": {
      const [columnId, value] = valueOf(step);
      if (step.kind === "edit") act(() => actions.commitCellValue({ rowId: target.id, columnId }, value));
      else act(() => actions.applyCellUpdates([{ viewRowIndex: at, columnId, value }], step.kind));
      return model.map((row, i) => (i === at ? { ...row, [columnId]: value } : row));
    }
    case "clear": {
      const end = step.row2 % model.length;
      act(() => {
        actions.selectCellAt({ row: at, col: step.col });
        actions.extendToAt({ row: end, col: step.col2 });
        actions.deleteSelection();
      });
      const [top, bottom] = [Math.min(at, end), Math.max(at, end)];
      const cleared = COLUMN_IDS.slice(Math.min(step.col, step.col2), Math.max(step.col, step.col2) + 1);
      return model.map((row, i) => (i < top || i > bottom ? row : { ...row, ...Object.fromEntries(cleared.map((c) => [c, EMPTY[c]])) }));
    }
    case "insert": {
      const id = grid.peekId();
      act(() => void actions.insertRows(at, 1, step.position));
      const next = [...model];
      next.splice(step.position === "above" ? at : at + 1, 0, { id, name: "", qty: null });
      return next;
    }
    case "duplicate": {
      const id = grid.peekId();
      act(() => void actions.duplicateRows([target.id]));
      const next = [...model];
      next.splice(at + 1, 0, { ...target, id });
      return next;
    }
    case "delete": {
      if (model.length === 1) return model;
      act(() => void actions.deleteRows([target.id]));
      return model.filter((_, i) => i !== at);
    }
    case "move": {
      const to = step.to % model.length;
      act(() => void actions.reorderRows(at, to));
      const next = model.filter((_, i) => i !== at);
      next.splice(to, 0, target);
      return next;
    }
  }
}

afterEach(cleanup);

describe("history agrees with a plain array model", () => {
  it("matches the model after every step, undo all restores the start, and redo all restores the end", () => {
    fc.assert(
      fc.property(startArb, fc.array(stepArb, { minLength: 1, maxLength: 100 }), (start, steps) => {
        cleanup();
        const grid = mount(start);
        const data = () => grid.store().getState().data;
        let model: Row[] = [...start];
        const past: Row[][] = [];
        let future: Row[][] = [];
        for (const step of steps) {
          if (step.kind === "undo" || step.kind === "redo") {
            const [from, to] = step.kind === "undo" ? [past, future] : [future, past];
            act(() => grid.history()[step.kind]());
            const snapshot = from.pop();
            if (snapshot) {
              to.push(model);
              model = snapshot;
            }
          } else {
            const next = run(grid, model, step);
            if (JSON.stringify(next) !== JSON.stringify(model)) {
              past.push(model);
              future = [];
            }
            model = next;
          }
          expect(data()).toEqual(model);
          expect(grid.history().historySize).toBe(past.length);
        }
        const end = future[0] ?? model;
        while (grid.history().canUndo) act(() => grid.history().undo());
        expect(data()).toEqual(start);
        while (grid.history().canRedo) act(() => grid.history().redo());
        expect(data()).toEqual(end);
      }),
      RUNS,
    );
  }, 30_000);
});

