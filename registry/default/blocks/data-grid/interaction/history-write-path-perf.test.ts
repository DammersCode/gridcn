import { describe, expect, it } from "vitest";
import { createHistory } from "./history";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

describe("replaceRowIds at scale", () => {
  it("rewrites a 5k-op entry for 5k swaps in one pass", () => {
    const makeOps = () => Array.from({ length: 5000 }, (_, i) => ({ type: "insert" as const, rowId: `t${i}`, row: { id: `t${i}`, name: "n" }, index: i }));
    const ops = makeOps();
    const swaps = Array.from({ length: 5000 }, (_, i) => ({ oldId: `t${i}`, newId: `s${i}`, oldRow: { id: `t${i}`, name: "n" }, newRow: { id: `s${i}`, name: "n" } }));
    const plainRewriteMs = bestMs(() => {
      const byOldId = new Map(swaps.map((swap) => [swap.oldId, swap]));
      return ops.map((op) => ({ ...op, rowId: byOldId.get(op.rowId)?.newId ?? op.rowId }));
    });
    // A fresh history per run: the first rewrite leaves no old id for a second one.
    const rewriteMs = () => {
      const history = createHistory<{ id: string; name: string }>();
      history.push({ source: "row-operation", ops: makeOps() });
      const start = performance.now();
      expect(history.replaceRowIds(swaps)).toBe(true);
      const ms = performance.now() - start;
      expect(history.undo()!.ops.map((op) => op.rowId)).toContain("s4999");
      return ms;
    };
    rewriteMs();
    const elapsed = Math.min(rewriteMs(), rewriteMs(), rewriteMs());
    expect(elapsed).toBeLessThan(budget({ floor: 20, cap: 60, k: 20, reference: plainRewriteMs }));
  });
});
