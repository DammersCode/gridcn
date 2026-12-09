import { act, cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string };
type Step = { kind: "rename"; row: number; to: string } | { kind: "insert"; id: string } | { kind: "delete"; row: number } | { kind: "undo" } | { kind: "redo" } | { kind: "undo-redo" };

const SEED_ENV = process.env["GRID_PROPERTY_SEED"];
const SEED = SEED_ENV === "random" ? Math.floor(Math.random() * 2 ** 31) : SEED_ENV ? Number(SEED_ENV) : 20261209;
const IDS = ["r0", "r1", "r2", "a", "b"];
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "name", header: "Name", accessorKey: "name" },
];
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant("rename" as const), row: fc.nat({ max: 9 }), to: fc.constantFrom(...IDS) }),
  fc.record({ kind: fc.constant("insert" as const), id: fc.constantFrom(...IDS) }),
  fc.record({ kind: fc.constant("delete" as const), row: fc.nat({ max: 9 }) }),
  fc.record({ kind: fc.constantFrom("undo" as const, "redo" as const, "undo-redo" as const) }),
);

function mount() {
  let data: readonly Row[] = [{ id: "r0", name: "x0" }, { id: "r1", name: "x1" }, { id: "r2", name: "x2" }];
  let history: UseDataGridHistoryResult<Row> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;
  const onSkip = vi.fn();
  function Capture() {
    store = useDataGridRawStore();
    return null;
  }
  function Harness() {
    const h = useDataGridHistory<Row>({ onSkip });
    history = h;
    return (
      <DataGridProvider data={data} columns={columns} getRowId={(row) => row.id} plugins={[h.plugin]} onDataChange={(next) => { data = next; }}>
        <DataGridRoot aria-label="Test">
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  return { data: () => data, history: () => history!, actions: () => store!.getState().actions, onSkip };
}

function run(grid: ReturnType<typeof mount>, step: Step): void {
  const rows = grid.data();
  const at = rows.length === 0 ? -1 : "row" in step ? step.row % rows.length : -1;
  const row = rows[at];
  if (step.kind === "rename" && row) {
    act(() => {
      grid.actions().startEditing({ rowId: row.id, columnId: "id" });
      grid.actions().commitEditing(step.to);
    });
    act(() => grid.actions().cancelEditing());
  } else if (step.kind === "insert") {
    act(() => void grid.history().record({ ops: [{ type: "insert", rowId: step.id, row: { id: step.id, name: "new" }, index: rows.length }] }));
  } else if (step.kind === "delete" && row) {
    act(() => void grid.history().record({ ops: [{ type: "delete", rowId: row.id, row, index: at }] }));
  } else if (step.kind === "undo") act(() => grid.history().undo());
  else if (step.kind === "redo") act(() => grid.history().redo());
  else if (step.kind === "undo-redo") {
    const before = grid.data();
    const skips = grid.onSkip.mock.calls.length;
    act(() => grid.history().undo());
    if (grid.onSkip.mock.calls.length !== skips || grid.data() === before) return;
    act(() => grid.history().redo());
    if (grid.onSkip.mock.calls.length === skips) expect(grid.data()).toEqual(before);
  }
}

afterEach(cleanup);

describe("history over row id edits", () => {
  it("never leaves two rows with one id, and an undo then a redo restores the rows", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { minLength: 1, maxLength: 12 }), (steps) => {
        const grid = mount();
        try {
          for (const step of steps) {
            run(grid, step);
            const ids = grid.data().map((row) => row.id);
            expect(new Set(ids).size).toBe(ids.length);
          }
        } finally {
          cleanup();
        }
      }),
      { seed: SEED, numRuns: 60 },
    );
  });
});
