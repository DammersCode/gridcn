import fc from "fast-check";
import { vi, describe, expect, it } from "vitest";
import { cellTypes as builtinCellTypes } from "../cell-types/cell-types";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import type { DataChange } from "../types";
import { applyChange, invertChange } from "./history";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

type Row = { id: string; name: string | null | undefined; qty: number | null | undefined };

const RUNS = { seed: 20261207, numRuns: 300 };
const COLUMN_IDS = ["name", "qty"] as const;

const columns = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

const nameArb = fc.constantFrom("a", "b", "", null, undefined);
const qtyArb = fc.constantFrom(0, 1, 2, null, undefined);
const dataArb = fc
  .array(fc.record({ name: nameArb, qty: qtyArb }), { maxLength: 8 })
  .map((rows) => rows.map((row, i): Row => ({ id: `r${i}`, ...row })));

const pickArb = fc.nat({ max: 100 });
const picksArb = fc.array(pickArb, { minLength: 1, maxLength: 4 });
const patchArb = fc.oneof(
  fc.record({ pick: pickArb, columnId: fc.constant("name" as const), value: nameArb }),
  fc.record({ pick: pickArb, columnId: fc.constant("qty" as const), value: qtyArb }),
);
type Patch = { pick: number; columnId: (typeof COLUMN_IDS)[number]; value: unknown };
type Step =
  | { kind: "edit"; patches: Patch[] }
  | { kind: "delete"; picks: number[] }
  | { kind: "duplicate"; picks: number[] }
  | { kind: "insert"; at: number; count: number; position: "above" | "below" }
  | { kind: "move"; picks: number[]; to: number }
  | { kind: "shift"; picks: number[]; delta: number }
  | { kind: "sort"; columnId: (typeof COLUMN_IDS)[number] | null };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  // repeated cells in one batch are the point: the prev of a twice-written cell is its pre-batch value
  fc.record({ kind: fc.constant("edit" as const), patches: fc.array(patchArb, { minLength: 1, maxLength: 6 }) }),
  fc.record({ kind: fc.constant("delete" as const), picks: picksArb }),
  fc.record({ kind: fc.constant("duplicate" as const), picks: picksArb }),
  fc.record({ kind: fc.constant("insert" as const), at: pickArb, count: fc.integer({ min: 1, max: 3 }), position: fc.constantFrom("above" as const, "below" as const) }),
  fc.record({ kind: fc.constant("move" as const), picks: picksArb, to: pickArb }),
  fc.record({ kind: fc.constant("shift" as const), picks: picksArb, delta: fc.integer({ min: -3, max: 3 }) }),
  fc.record({ kind: fc.constant("sort" as const), columnId: fc.constantFrom("name" as const, "qty" as const, null) }),
);

function makeStore(data: readonly Row[], changes: DataChange<Row>[]) {
  let made = 0;
  return createDataGridStore({
    defaultData: data,
    columns,
    getRowId: (row: Row) => row.id,
    cellTypes: builtinCellTypes,
    createRow: (): Row => ({ id: `n${made++}`, name: "", qty: null }),
    duplicateRow: (row: Row): Row => ({ ...row, id: `${row.id}c${made++}` }),
    onDataChange: (_next: readonly Row[], change: DataChange<Row>) => void changes.push(change),
  } as unknown as InternalSyncProps);
}
type Store = ReturnType<typeof makeStore>;

const rowsOf = (store: Store) => store.getState().data as readonly Row[];
const getRowId = (row: Row) => row.id;
const unique = (values: number[]) => [...new Set(values)];

function run(store: Store, step: Step): void {
  const { actions } = store.getState();
  const rows = rowsOf(store);
  const shown = store.getState().viewIndex.length;
  if (rows.length === 0 && step.kind !== "insert" && step.kind !== "sort") return;
  const idAt = (pick: number) => rows[pick % rows.length]!.id;
  switch (step.kind) {
    case "edit":
      actions.updateCells(step.patches.map((p) => ({ rowId: idAt(p.pick), columnId: p.columnId, value: p.value })), { source: "edit" });
      return;
    case "delete":
      actions.deleteRows(step.picks.map(idAt));
      return;
    case "duplicate":
      actions.duplicateRows(step.picks.map(idAt));
      return;
    case "insert":
      if (shown > 0) actions.insertRowsAt(step.at % shown, step.count, step.position);
      return;
    case "move":
      if (shown > 0) actions.moveRowsAt(unique(step.picks.map((p) => p % shown)), step.to % (shown + 1));
      return;
    case "shift":
      if (shown > 0) actions.moveRowsBy(unique(step.picks.map((p) => p % shown)), step.delta);
      return;
    case "sort":
      actions.setSortState(step.columnId ? [{ columnId: step.columnId, direction: "asc" }] : []);
  }
}

describe("every emitted DataChange round-trips the data", () => {
  it("replays forward to the store data, undoes back to the data before it, and names each written cell's pre-batch and final value", () => {
    fc.assert(
      fc.property(dataArb, fc.array(stepArb, { maxLength: 10 }), (data, steps) => {
        const changes: DataChange<Row>[] = [];
        const store = makeStore(data, changes);
        for (const step of steps) {
          const before = rowsOf(store);
          changes.length = 0;
          run(store, step);
          const after = rowsOf(store);
          const replayed = changes.reduce<readonly Row[]>((rows, change) => applyChange(rows, change, getRowId), before);
          expect(replayed, `${step.kind} replays`).toEqual(after);
          const undone = [...changes].reverse().reduce<readonly Row[]>((rows, change) => applyChange(rows, invertChange(change), getRowId), after);
          expect(undone, `${step.kind} undoes`).toEqual(before);
          for (const op of changes.flatMap((change) => change.ops)) {
            if (op.type !== "update") continue;
            const prevRow = before.find((row) => row.id === op.rowId);
            const nextRow = after.find((row) => row.id === op.rowId);
            for (const cell of op.cells ?? []) {
              const field = cell.columnId as keyof Row;
              expect(cell.prev, `prev of ${op.rowId}.${field}`).toBe(prevRow?.[field]);
              expect(cell.value, `value of ${op.rowId}.${field}`).toBe(nextRow?.[field]);
            }
          }
        }
      }),
      RUNS,
    );
  });
});
