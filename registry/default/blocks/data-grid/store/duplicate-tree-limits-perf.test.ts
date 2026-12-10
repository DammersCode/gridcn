import { describe, expect, it } from "vitest";
import { startDuplicateCopies } from "./commit";
import { GateRun } from "./gate-signal";
import type { DataGridStoreState } from "./types";
import { bestMs } from "../test/perf-budget.test-helper";

type Row = { id: string; parent: string | null };

function state(data: Row[], duplicateRow: unknown): DataGridStoreState {
  return {
    data,
    getRowId: (row: Row) => row.id,
    getParentId: (row: Row) => row.parent,
    duplicateRow,
  } as unknown as DataGridStoreState;
}

const copyOfRow = (row: Row, _i: number, ctx: { parentId?: string | null }) => ({ id: `${row.id}-copy`, parent: ctx.parentId ?? null });

describe("duplicating selected tree rows", () => {
  it("takes linear time for 160k parent and child pairs", () => {
    const data: Row[] = [];
    for (let i = 0; i < 80_000; i++) data.push({ id: `p${i}`, parent: null }, { id: `c${i}`, parent: `p${i}` });
    const s = state(data, copyOfRow);
    const selected = data.map((_, i) => i);
    let copies: unknown;
    const duplicateMs = bestMs(() => (copies = startDuplicateCopies(s, selected, new GateRun("duplicateRow"))), 3);
    expect(copies).toBeInstanceOf(Map);
    expect((copies as Map<number, Row>).size).toBe(160_000);
    // The floor: one id map and one copy per row.
    const plainMs = bestMs(() => {
      const ids = new Map(data.map((row, i) => [row.id, i]));
      return new Map(data.map((row, i) => [i, copyOfRow(row, i, { parentId: row.parent === null ? null : `${data[ids.get(row.parent) ?? 0]?.id}-copy` })]));
    }, 3);
    // Idle runs measured 3.5; a parent lookup by scan measured 600.
    expect(duplicateMs / plainMs, `duplicate ${duplicateMs.toFixed(1)} ms, plain ${plainMs.toFixed(1)} ms`).toBeLessThan(8);
  });
});
