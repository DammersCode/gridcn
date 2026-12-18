import { describe, expect, it } from "vitest";
import type { DataChange, DataOp } from "../types";
import type { DataGridActions } from "./types";
import { groupChangeByRow, saveByRow, type SaveContext } from "./write-ack";
import { fastestRatio } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string };

// The wrapper only hands `actions` on to `saveRow`; these tests never call it.
const ctx: SaveContext = { actions: {} as DataGridActions, signal: new AbortController().signal };

const changeOf = (count: number, offset = 0): DataChange<Row> => ({
  source: "paste",
  ops: Array.from({ length: count }, (_, i): DataOp<Row> => {
    const rowId = `r${offset + i}`;
    return { type: "update", rowId, row: { id: rowId, name: "B" }, prev: { id: rowId, name: "A" }, cells: [{ columnId: "name", value: "B", prev: "A" }] };
  }),
});

const LARGE = 100_000;
const SMALL = 1_000;
const SMALL_CHANGES = LARGE / SMALL;

describe("saveByRow at 100k rows", () => {
  it("queues one 100k-row change at about the cost of 100 changes of 1k rows", async () => {
    const large = changeOf(LARGE);
    const smalls = Array.from({ length: SMALL_CHANGES }, (_, i) => changeOf(SMALL, i * SMALL));
    // Concurrency 1 puts every row but the first in the waiting queue.
    const onSave = saveByRow<Row>(() => undefined, { concurrency: 1 });
    const timeMs = async (run: () => Promise<unknown>) => {
      const start = performance.now();
      await run();
      return performance.now() - start;
    };
    const runLarge = () => onSave(large, ctx);
    const runSmalls = async () => {
      for (const change of smalls) await onSave(change, ctx);
    };
    let largeMs = Infinity;
    let smallsMs = Infinity;
    for (let round = 0; round < 4; round++) {
      const largeRun = await timeMs(runLarge);
      const smallsRun = await timeMs(runSmalls);
      if (round === 0) continue;
      largeMs = Math.min(largeMs, largeRun);
      smallsMs = Math.min(smallsMs, smallsRun);
    }
    expect(largeMs / smallsMs, `100k ${largeMs.toFixed(1)} ms, 100 x 1k ${smallsMs.toFixed(1)} ms`).toBeLessThan(10);
  }, 120_000);
});

describe("groupChangeByRow at 100k ops", () => {
  it("groups one 100k-op change at about the cost of 100 changes of 1k ops", () => {
    const large = changeOf(LARGE);
    const smalls = Array.from({ length: SMALL_CHANGES }, (_, i) => changeOf(SMALL, i * SMALL));
    const { ratio, subjectMs, referenceMs } = fastestRatio(
      () => groupChangeByRow(large),
      () => smalls.map((change) => groupChangeByRow(change)),
    );
    expect(ratio, `100k ${subjectMs.toFixed(1)} ms, 100 x 1k ${referenceMs.toFixed(1)} ms`).toBeLessThan(10);
  }, 60_000);
});
