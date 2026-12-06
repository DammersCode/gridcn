import { describe, expect, it } from "vitest";
import { buildViewIndex, type CellAccessor } from "./build-view-index";
import { updateViewIndex } from "./incremental-view-index";
import { plainMarkScan } from "../test/perf-budget.test-helper";

const ROWS = 100_000;
const TOUCHED = 200;

describe("updateViewIndex re-sort of a live tick", () => {
  it("re-places 200 touched rows at 100k rows in about one scan and two copies of the view", () => {
    const scores = Array.from({ length: ROWS }, (_, i) => (i * 7919) % 1000);
    const accessor: CellAccessor = {
      getText: (row) => String(scores[row]),
      compare: () => (a, b) => (scores[a] ?? 0) - (scores[b] ?? 0),
      isEmpty: () => false,
    };
    const opts = { sorts: [{ columnId: "score", direction: "desc" as const }], filters: [] };
    let view = buildViewIndex(ROWS, accessor, opts);
    let mergeMs = Infinity;
    let referenceMs = Infinity;
    let sink = 0;
    for (let round = 0; round < 15; round++) {
      const touched = Array.from({ length: TOUCHED }, (_, i) => (round * 104_729 + i * 7_727) % ROWS);
      for (const row of touched) scores[row] = (row + round * 31) % 1000;
      let start = performance.now();
      const result = updateViewIndex(view, touched, accessor, opts);
      mergeMs = Math.min(mergeMs, performance.now() - start);
      if (!result.viewIndex) throw new Error(`bailed: ${result.bail}`);
      view = result.viewIndex;
      const mark = new Uint8Array(ROWS);
      for (const row of touched) mark[row] = 1;
      start = performance.now();
      sink ^= plainMarkScan(view, mark) + view.slice().length + view.slice().length;
      referenceMs = Math.min(referenceMs, performance.now() - start);
    }
    expect(sink).not.toBeNaN();
    expect(view).toEqual(buildViewIndex(ROWS, accessor, opts));
    // Idle runs measured 1.9 to 2.3, also under coverage; a pass that pushes every row to a new array measured 4.2 to 5.2.
    expect(mergeMs / referenceMs, `re-sort ${mergeMs.toFixed(2)} ms, scan and two copies ${referenceMs.toFixed(2)} ms`).toBeLessThan(3.2);
  }, 60_000);
});
