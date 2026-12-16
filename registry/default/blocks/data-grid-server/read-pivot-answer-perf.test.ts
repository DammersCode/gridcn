import { describe, expect, it } from "vitest";
import { MAX_PIVOT_DESCRIPTORS, readPivotAnswer } from "./read-pivot-answer";
import { bestMs, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const GROUPS = 200;
const COLUMNS = 200;
const options = { columnId: "year", values: [{ columnId: "amount", reducer: "sum" }] } as const;
const noWarn = () => undefined;

describe("readPivotAnswer perf", () => {
  it("reads and maps a wide pivot answer against a same-run plain loop", ({ annotate }) => {
    const pivotColumns = Array.from({ length: COLUMNS }, (_, i) => ({ path: [2000 + i], valueIndex: 0 }));
    const groups = Array.from({ length: GROUPS }, (_, g) => ({ pivotCells: Array.from({ length: COLUMNS }, (_, c) => (c % 7 === 0 ? null : g * c)) }));
    const answer = { groups, pivotColumns };
    const held = readPivotAnswer(answer, GROUPS, options, noWarn).columns;
    const read = () => readPivotAnswer(answer, GROUPS, { ...options, held }, noWarn);
    read();
    const ratio = bestMs(read, 20) / plainLoopMs();
    // Noted only: under coverage, idle and next to 16 busy processes, clean ran 0.15-0.24 and a read timed twice 0.26-0.40.
    annotate(`read / plain loop ${ratio.toFixed(3)}`);
  });

  it("rejects an oversized descriptor list before reading any of it", () => {
    let reads = 0;
    const pivotColumns = Array.from({ length: MAX_PIVOT_DESCRIPTORS + 1 }, (_, i) => ({ get path() { return (reads++, [i]); }, valueIndex: 0 }));
    expect(() => readPivotAnswer({ groups: [], pivotColumns }, 0, options, noWarn)).toThrow(TypeError);
    // Reading all 5,001 descriptors first measured 1.7 ms against 0.0024 ms.
    expect(reads).toBe(0);
  });
});
