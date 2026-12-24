import { describe, it, expect } from "vitest";
import { applyChange, createHistory } from "./history";
import { buildRollback, rebaseOntoCurrent } from "./rollback";
import type { DataChange, DataOp } from "../types";
import { fastestRatio, plainIdMap } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string; age: number };

const getRowId = (row: Row) => row.id;

describe("applyChange scale guard (100k rows)", () => {
  it("applies a 500-op batch scattered through the end of the data without an O(n^2) freeze", () => {
    const n = 100_000;
    const data: Row[] = Array.from({ length: n }, (_, i) => ({ id: `r-${i}`, name: `name-${i}`, age: i }));
    const ops: DataOp<Row>[] = [];
    for (let i = 0; i < 250; i++) {
      const id = `r-${n - 1 - i * 200}`;
      ops.push({ type: "update", rowId: id, row: { id, name: "updated", age: 1 }, prev: { id, name: "prev", age: 0 } });
    }
    for (let i = 0; i < 125; i++) {
      const id = `r-${n - 500 - i * 200}`;
      ops.push({ type: "delete", rowId: id, row: { id, name: "deleted", age: 2 }, index: n - 500 - i * 200 });
    }
    for (let i = 0; i < 125; i++) {
      const id = `ins-${i}`;
      ops.push({ type: "insert", rowId: id, row: { id, name: "inserted", age: 3 }, index: n - 1 - i * 200 });
    }
    const change: DataChange<Row> = { source: "edit", ops };

    let applyMs = Infinity;
    let copyMs = Infinity;
    let sink = 0;
    for (let round = 0; round < 8; round++) {
      let start = performance.now();
      sink += applyChange(data, change, getRowId).length;
      if (round >= 2) applyMs = Math.min(applyMs, performance.now() - start);
      // The floor of a batch with deletes and inserts: one id map of every row.
      start = performance.now();
      sink += plainIdMap(data, getRowId).size;
      if (round >= 2) copyMs = Math.min(copyMs, performance.now() - start);
    }
    expect(sink).toBeGreaterThan(0);
    // Idle runs measured 2.4, 3.8 under coverage; a row id lookup by scan per change entry measured 10.
    expect(applyMs / copyMs, `applyChange ${applyMs.toFixed(2)} ms, id map ${copyMs.toFixed(2)} ms`).toBeLessThan(6);
  });
});

describe("rollbackPart scale guard", () => {
  it("rolls back a paste that a newer paste covers in time linear in its rows", () => {
    const paste = (rows: number, value: number): DataChange<Row> => ({
      source: "paste",
      ops: Array.from({ length: rows }, (_, i) => {
        const id = `r-${i}`;
        const row = { id, name: "", age: 0 };
        return { type: "update", rowId: id, row, prev: row, cells: ["name", "age", "a", "b"].map((columnId) => ({ columnId, value, prev: value - 1 })) };
      }),
    });
    const rollbackOf = (rows: number) => {
      const [first, second] = [paste(rows, 1), paste(rows, 2)];
      return () => {
        const history = createHistory<Row>();
        history.push(first);
        history.push(second);
        expect(history.rollbackPart(first).ops).toHaveLength(0);
      };
    };
    const { ratio, subjectMs, referenceMs } = fastestRatio(rollbackOf(4_000), rollbackOf(500), { warmup: 3, rounds: 7 });
    // Idle runs measured 8 to 23; mapping every newer row per cell measured 62 to 90.
    expect(ratio, `4,000 rows ${subjectMs.toFixed(2)} ms, 500 rows ${referenceMs.toFixed(2)} ms`).toBeLessThan(32);
  }, 60_000);
});

describe("undo and rollback of wide rows", () => {
  type WideRow = { id: string } & Record<string, unknown>;

  it.each([
    ["rebaseOntoCurrent", rebaseOntoCurrent<WideRow>],
    ["buildRollback", (change: DataChange<WideRow>, source: Parameters<typeof buildRollback<WideRow>>[1]) => buildRollback(change, source)],
  ])("%s copies a row once, so a cell of a 300-column row costs about as much as a cell of a 5-column row", (_name, run) => {
    const pasteOver = (rowCount: number, columnCount: number) => {
      const columns = Array.from({ length: columnCount }, (_, c) => ({ id: `c${c}`, accessorKey: `c${c}` }));
      // parsed like a server answer: V8 copies a parsed wide row slowly, a row spread from one literal fast
      const rowsOf = (value: number): WideRow[] => JSON.parse(JSON.stringify(Array.from({ length: rowCount }, (_, r) => ({ id: `r${r}`, ...Object.fromEntries(columns.map(({ id }) => [id, value])) }))));
      const [before, data] = [rowsOf(1), rowsOf(2)];
      const ops = data.map((row, r): DataOp<WideRow> => ({ type: "update", rowId: row.id, row, prev: before[r]!, cells: columns.map(({ id }) => ({ columnId: id, value: 2, prev: 1 })) }));
      return () => expect(run({ source: "paste", ops }, { data, getRowId: (row) => row.id, columns }).ops).toHaveLength(rowCount);
    };
    const { ratio, subjectMs, referenceMs } = fastestRatio(pasteOver(50, 300), pasteOver(3_000, 5), { warmup: 3, rounds: 7 });
    // Idle runs measured 2 to 4; one copy of the row per cell measured 54 to 83.
    expect(ratio, `300 columns ${subjectMs.toFixed(2)} ms, 5 columns ${referenceMs.toFixed(2)} ms`).toBeLessThan(15);
  }, 60_000);
});
