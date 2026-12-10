import { describe, expect, it } from "vitest";

import type { ColumnGroupDef } from "../types";
import { buildColumnGroupModel, computeHeaderRows } from "./column-groups";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const col = (id: string, pin?: "start" | "end") => ({ id, pin });

describe("computeHeaderRows", () => {
  it("stays within the 1 ms budget (about 8x the measured 0.12 ms) at 500 columns and depth 3", () => {
    const cols = Array.from({ length: 500 }, (_, i) => `c${i}`);
    const defs: ColumnGroupDef[] = [];
    for (let i = 0; i < 25; i++) {
      const outer: ColumnGroupDef = { id: `o${i}`, header: "o", children: [] };
      const kids = outer.children as (string | ColumnGroupDef)[];
      for (let j = 0; j < 5; j++) {
        const mid: ColumnGroupDef = { id: `m${i}-${j}`, header: "m", children: [] };
        const inner: ColumnGroupDef = { id: `n${i}-${j}`, header: "n", children: cols.slice(i * 20 + j * 4, i * 20 + j * 4 + 4) };
        (mid.children as ColumnGroupDef[]).push(inner);
        kids.push(mid);
      }
      defs.push(outer);
    }
    const model = buildColumnGroupModel(defs, cols);
    const visible = cols.map((id) => col(id));
    computeHeaderRows(visible, model);
    const start = performance.now();
    for (let i = 0; i < 20; i++) computeHeaderRows(visible, model);
    const perCall = (performance.now() - start) / 20;
    expect(model!.depth).toBe(3);
    expect(perCall).toBeLessThan(budget({ floor: 0.5, cap: 1, k: 0.15, reference: plainLoopMs() }));
  });
});
