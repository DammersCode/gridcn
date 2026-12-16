import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef, DataChange } from "../types";
import {
  DataGridProvider,
  useDataGridActiveCell,
  useDataGridInternalActions,
  useDataGridSelection,
  type DataGridSyncProps } from "../store";

import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

const makeRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: String(i), name: `Row ${i}` }));

function setup(n: number, overrides: Partial<DataGridSyncProps<Row>> = {}) {
  const onDataChange = vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={makeRows(n)} columns={columns} getRowId={(r) => r.id} onDataChange={onDataChange} {...overrides}>
        {children}
      </DataGridProvider>
    );
  }
  const hook = renderHook(
    () => ({ actions: useDataGridInternalActions(), selection: useDataGridSelection(), activeCell: useDataGridActiveCell() }),
    { wrapper: Wrapper },
  );
  return { onDataChange, ...hook };
}

/** Fastest of `runs` moves after one untimed move; every move must emit one change of 1,000 `ops`, so a move that does nothing cannot win. */
function bestMoveMs(onDataChange: ReturnType<typeof setup>["onDataChange"], move: (round: number) => void, runs = 3): number {
  let best = Infinity;
  for (let round = 0; round <= runs; round++) {
    const start = performance.now();
    act(() => move(round));
    if (round > 0) best = Math.min(best, performance.now() - start);
    expect(onDataChange).toHaveBeenCalledTimes(round + 1);
    expect(onDataChange.mock.calls[round]![1].ops).toHaveLength(1000);
  }
  return best;
}

describe("batch reorder cost at 100,000 rows", () => {
  it("moves 1,000 rows in one change inside the budget", () => {
    const { onDataChange, result } = setup(100_000);
    const rows = Array.from({ length: 1000 }, (_, i) => i * 50);
    const ms = bestMoveMs(onDataChange, (round) => void result.current.actions.moveRowsAt(rows, round % 2 ? 60_001 : 40_000));
    expect(ms).toBeLessThan(budget({ floor: 25, cap: 100, k: 10, reference: plainLoopMs() }));
  });

  it("moves 1,000 rows by id in one change inside the budget", () => {
    const { onDataChange, result } = setup(100_000);
    const rowIds = Array.from({ length: 1000 }, (_, i) => String(i * 50));
    const ms = bestMoveMs(onDataChange, (round) => void result.current.actions.moveRows(rowIds, { afterRowId: round % 2 ? "60001" : "40001" }));
    expect(ms).toBeLessThan(budget({ floor: 25, cap: 100, k: 10, reference: plainLoopMs() }));
  });
});
