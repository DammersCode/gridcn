import { describe, expect, it } from "vitest";
import { startDuplicateCopies } from "./commit";
import { GateRun } from "./gate-signal";
import type { DataGridStoreState } from "./types";
import { ciFactor } from "../test/perf-budget.test-helper";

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
    const run = new GateRun("duplicateRow");
    const started = performance.now();
    const copies = startDuplicateCopies(state(data, copyOfRow), data.map((_, i) => i), run);
    expect(copies).toBeInstanceOf(Map);
    expect((copies as Map<number, Row>).size).toBe(160_000);
    expect(performance.now() - started).toBeLessThan(1000 * ciFactor(2));
  });

  it("copies a selected chain of 50k levels without a stack overflow", () => {
    const data: Row[] = Array.from({ length: 50_000 }, (_, i) => ({ id: `n${i}`, parent: i === 0 ? null : `n${i - 1}` }));
    const copies = startDuplicateCopies(state(data, copyOfRow), data.map((_, i) => i), new GateRun("duplicateRow"));
    expect(copies).toBeInstanceOf(Map);
    expect((copies as Map<number, Row>).get(49_999)!.parent).toBe("n49998-copy");
  });

  it("does not hang on a cycle of selected ids and copies each row once", () => {
    const data: Row[] = [{ id: "a", parent: "b" }, { id: "b", parent: "a" }];
    const called: string[] = [];
    const copies = startDuplicateCopies(state(data, (row: Row, i: number, ctx: { parentId?: string | null }) => (called.push(row.id), copyOfRow(row, i, ctx))), [0, 1], new GateRun("duplicateRow"));
    expect(copies).toBeInstanceOf(Map);
    expect([...called].sort()).toEqual(["a", "b"]);
  });

  it("runs a parent copy before its children and hands the copy id down", () => {
    const data: Row[] = [{ id: "c", parent: "b" }, { id: "b", parent: "a" }, { id: "a", parent: null }];
    const called: string[] = [];
    const copies = startDuplicateCopies(state(data, (row: Row, i: number, ctx: { parentId?: string | null }) => (called.push(`${row.id}:${ctx.parentId}`), copyOfRow(row, i, ctx))), [0, 1, 2], new GateRun("duplicateRow"));
    expect(called).toEqual(["a:null", "b:a-copy", "c:b-copy"]);
    expect((copies as Map<number, Row>).size).toBe(3);
  });
});
