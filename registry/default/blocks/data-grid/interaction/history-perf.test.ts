import { describe, expect, it } from "vitest";
import type { DataChange, DataOp } from "../types";
import { applyChange } from "./history";
import { rebaseOntoCurrent } from "./rollback";

type Row = { id: string; name: string; age: number };

const ROW_COUNT = 300_000;
/** An undo of a few cells costs about one read of every row id, not a map of them all; idle runs measured under 3x, a map of every row 24x to 38x. */
const MAX_RATIO = 8;

const getRowId = (row: Row) => row.id;
const data: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r-${i}`, name: `name-${i}`, age: i }));
const columns = [{ id: "name", accessorKey: "name" }];

// The edited rows sit at the end, so a scan that stops at the last wanted id still reads every row.
const updates: DataOp<Row>[] = Array.from({ length: 4 }, (_, k) => {
  const prev = data[ROW_COUNT - 1 - k]!;
  return { type: "update", rowId: prev.id, row: { ...prev, name: "edited" }, prev, cells: [{ columnId: "name", value: "edited", prev: prev.name }] };
});
const change: DataChange<Row> = { source: "history", ops: updates };

let sink = 0;
/** The floor of any id lookup: one read of every row id. */
function readEveryId(): void {
  for (let i = 0; i < data.length; i++) sink ^= getRowId(data[i]!).length;
}

/** The fastest of `rounds` runs of each function, run in turn so both see the same machine load. */
function fastest(fns: Record<"subject" | "baseline", () => void>, rounds = 15, warmup = 5): { subject: number; baseline: number } {
  const best = { subject: Number.POSITIVE_INFINITY, baseline: Number.POSITIVE_INFINITY };
  for (let round = 0; round < warmup + rounds; round++) {
    for (const name of ["subject", "baseline"] as const) {
      const start = performance.now();
      fns[name]();
      const ms = performance.now() - start;
      if (round >= warmup) best[name] = Math.min(best[name], ms);
    }
  }
  return best;
}

describe("undo and redo cost at scale", () => {
  it("applyChange of a few cell updates reads each row id once instead of mapping every row", () => {
    const { subject, baseline } = fastest({ subject: () => void applyChange(data, change, getRowId), baseline: readEveryId });
    expect(subject / baseline, `applyChange ${subject.toFixed(2)} ms, id read ${baseline.toFixed(2)} ms`).toBeLessThan(MAX_RATIO);
    expect(sink).not.toBeNaN();
  });

  it("rebaseOntoCurrent of a few cell updates reads each row id once instead of mapping every row", () => {
    const source = { data, getRowId, columns };
    const { subject, baseline } = fastest({ subject: () => void rebaseOntoCurrent(change, source), baseline: readEveryId });
    expect(subject / baseline, `rebaseOntoCurrent ${subject.toFixed(2)} ms, id read ${baseline.toFixed(2)} ms`).toBeLessThan(MAX_RATIO);
  });
});
