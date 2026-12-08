import { act, cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { DataGridProvider, useDataGridStoreApi, type DataGridStoreState } from ".";

type Row = { id: string; a: string; b: string };
type Edit = { row: number; col: "a" | "b" | "both"; value: string };
type Outcome = "accept" | "refuse" | "refuse-a";

const RUNS = { seed: 20261206, numRuns: 200 };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
];
const start: readonly Row[] = [
  { id: "r0", a: "0", b: "0" },
  { id: "r1", a: "0", b: "0" },
];

const editArb: fc.Arbitrary<Edit> = fc.record({ row: fc.nat({ max: 1 }), col: fc.constantFrom("a" as const, "b" as const, "both" as const), value: fc.constantFrom("1", "2", "3", "4") });
const outcomeArb = fc.constantFrom<Outcome>("accept", "refuse", "refuse-a");
const caseArb = fc
  .array(editArb, { minLength: 1, maxLength: 6 })
  .chain((edits) => fc.tuple(fc.constant(edits), fc.shuffledSubarray(edits.map((_, i) => i), { minLength: edits.length }), fc.array(outcomeArb, { minLength: edits.length, maxLength: edits.length })));

type Pending = { change: DataChange<Row>; resolve: (ack?: { rejected: { rowId: string; columnId: string }[] }) => void; reject: () => void };

function mount() {
  let store: StoreApi<DataGridStoreState> | null = null;
  const pending: Pending[] = [];
  const refused: DataChange<Row>[] = [];
  function Probe() {
    store = useDataGridStoreApi();
    return null;
  }
  render(
    <DataGridProvider
      columns={columns}
      getRowId={(row: Row) => row.id}
      defaultData={start}
      onSave={(change: DataChange<Row>) =>
        new Promise<{ rejected: { rowId: string; columnId: string }[] } | undefined>((resolve, reject) => {
          pending.push({ change, resolve, reject: () => reject(new Error("refused")) });
        })
      }
      onSaveRejected={({ change }) => void refused.push(change)}
    >
      <Probe />
    </DataGridProvider>,
  );
  return { store: () => store!, pending, refused };
}

afterEach(cleanup);

describe("optimistic saves that settle in any order", () => {
  it("end with the rows the server holds, and report every refused edit", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async ([edits, order, outcomes]) => {
        cleanup();
        const grid = mount();
        // an edit that writes the value a cell already holds sends no save
        const saveOf = edits.map((edit) => {
          const before = grid.pending.length;
          const rowId = start[edit.row]!.id;
          const actions = grid.store().getState().actions;
          if (edit.col === "both") act(() => actions.applyCellUpdates([{ viewRowIndex: edit.row, columnId: "a", value: edit.value }, { viewRowIndex: edit.row, columnId: "b", value: `${edit.value}b` }], { source: "paste" }));
          else act(() => actions.commitCellValue({ rowId, columnId: edit.col }, edit.value));
          return grid.pending.length > before ? grid.pending[before] : undefined;
        });
        // the server applies each accepted cell in the order it received the edit
        const server = start.map((row) => ({ ...row }));
        saveOf.forEach((save, i) => {
          if (!save || outcomes[i] === "refuse") return;
          for (const op of save.change.ops) {
            if (op.type !== "update") continue;
            const row = server.find((r) => r.id === op.rowId)!;
            for (const cell of op.cells ?? []) if (!(outcomes[i] === "refuse-a" && cell.columnId === "a")) row[cell.columnId as "a" | "b"] = String(cell.value);
          }
        });
        let refusals = 0;
        for (const i of order) {
          const save = saveOf[i];
          if (!save) continue;
          if (outcomes[i] !== "accept") refusals++;
          const rowId = save.change.ops[0]!.rowId;
          await act(async () => (outcomes[i] === "accept" ? save.resolve() : outcomes[i] === "refuse" ? save.reject() : save.resolve({ rejected: [{ rowId, columnId: "a" }] })));
        }
        await act(async () => {});
        expect(grid.store().getState().data).toEqual(server);
        expect(grid.refused).toHaveLength(refusals);
      }),
      RUNS,
    );
  });
});

describe("refused saves of a cell that a later edit set to the same value", () => {
  async function settle(values: string[], outcomes: { index: number; accept: boolean }[]) {
    const grid = mount();
    for (const value of values) act(() => grid.store().getState().actions.commitCellValue({ rowId: "r0", columnId: "a" }, value));
    const sent = [...grid.pending];
    for (const { index, accept } of outcomes) await act(async () => (accept ? sent[index]!.resolve() : sent[index]!.reject()));
    return (grid.store().getState().data as Row[])[0]!.a;
  }

  it("keeps the value of a later accepted edit when an older refused edit wrote the same value", async () => {
    const outcomes = [{ index: 0, accept: false }, { index: 1, accept: true }, { index: 2, accept: true }];
    expect(await settle(["1", "2", "1"], outcomes)).toBe("1");
  });

  it("keeps the value of a later accepted edit when it settles before the older refusal", async () => {
    const outcomes = [{ index: 2, accept: true }, { index: 1, accept: true }, { index: 0, accept: false }];
    expect(await settle(["1", "2", "1"], outcomes)).toBe("1");
  });

  it("reverts to the start when every edit is refused, newest first or oldest first", async () => {
    expect(await settle(["1", "2", "1"], [{ index: 2, accept: false }, { index: 1, accept: false }, { index: 0, accept: false }])).toBe("0");
    cleanup();
    expect(await settle(["1", "2", "1"], [{ index: 0, accept: false }, { index: 1, accept: false }, { index: 2, accept: false }])).toBe("0");
  });

  it("reverts to the last accepted value when the newest edit is refused", async () => {
    expect(await settle(["1", "2", "1"], [{ index: 0, accept: true }, { index: 2, accept: false }, { index: 1, accept: true }])).toBe("2");
  });
});
