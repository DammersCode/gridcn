import { describe, it, expect } from "vitest";
import { applyChange } from "./history";
import type { DataChange, DataOp } from "../types";
import { plainIdMap } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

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
