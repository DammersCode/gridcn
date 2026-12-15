import { describe, expect, it } from "vitest";
import { groupIdOf } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { createGroupStore, evictPivotCells, landPivotGroups, layoutView, listFor, MAX_PIVOT_CELLS } from "./group-lists";
import { readGroupsAnswer } from "./read-groups-answer";
import { fastestRatio, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const GROUPS = 10_000;
const COLUMNS = 200;
const BLOCK = 200;
const OPTIONS = { columnId: "city", values: [{ columnId: "qty", reducer: "sum" as const }] };
const pivotColumns = Array.from({ length: COLUMNS }, (_, key) => ({ path: [`k${key}`], valueIndex: 0 }));

const answerFor = (block: number) => ({
  groups: Array.from({ length: BLOCK }, (_, i) => ({ key: `g${block * BLOCK + i}`, childCount: 1, totalRowCount: 1, pivotCells: pivotColumns.map((_, key) => (key % 7 === 0 ? null : key)) })),
  groupCount: GROUPS,
  totalRowCount: GROUPS,
  pivotColumns,
});

const floorAnswer = answerFor(0);
/** Copies one block's cells into typed arrays and pushes the view rows once: the floor of any landing. */
const landingFloor = () => {
  const rows: unknown[] = [];
  for (const group of floorAnswer.groups) Float64Array.from(group.pivotCells, (cell) => cell ?? NaN);
  for (let row = 0; row < GROUPS; row++) rows.push(undefined);
};

describe("pivot store perf", () => {
  it("lands one 200-group block of a 10,000 × 200 pivot, with eviction and layout, within a few same-run block copies", () => {
    const store = createGroupStore<never>(["region"], BLOCK, true);
    const top = listFor(store, [], null);
    const blocks = GROUPS / BLOCK;
    const answers = Array.from({ length: blocks }, (_, block) => answerFor(block));
    let stamp = 0;
    const landOne = (block: number) => {
      const range = { start: block * BLOCK, end: (block + 1) * BLOCK };
      const read = readGroupsAnswer(answers[block], range, { topLevel: true, aggregates: [{ columnId: "qty", reducer: "sum" }] }, () => {});
      landPivotGroups(store, top, block, answers[block], read, OPTIONS, ++stamp, () => {});
      evictPivotCells(store, (_, kept) => kept === block);
      return layoutView(store, () => false, () => undefined);
    };
    for (let block = 0; block < blocks; block++) landOne(block);
    // the regression this guards re-copied every held block per landing: the cells of the other blocks keep their identity
    const heldBefore = top.entries.map((entry) => (entry as { cells?: Float64Array } | undefined)?.cells);
    landOne(3);
    let compared = 0;
    top.entries.forEach((entry, row) => {
      const cells = (entry as { cells?: Float64Array } | undefined)?.cells;
      if (Math.floor(row / BLOCK) === 3 || !cells || !heldBefore[row]) return;
      compared++;
      expect(cells, `row ${row}`).toBe(heldBefore[row]);
    });
    expect(compared).toBeGreaterThan(BLOCK);
    let next = 0;
    let length = 0;
    const ratio = pairedMedian(
      landingFloor,
      () => {
        length = landOne(next).data.length;
        next = (next + 7) % blocks;
      },
      (floorMs, landingMs) => landingMs / floorMs,
      11,
    );
    expect(length).toBe(GROUPS);
    const bytes = top.entries.reduce<number>((total, entry) => total + ((entry as { cells?: Float64Array } | undefined)?.cells?.byteLength ?? 0), 0);
    expect(bytes).toBeLessThanOrEqual(MAX_PIVOT_CELLS * 8);
    // Idle runs measured 1.8 and a full-suite run up to 4.2, so the ratio only catches a gross slowdown; the identity check above guards the copy.
    expect(ratio, "landing / block copy and view rows").toBeLessThan(6);
  });

  it("lands one 200-group child block 3 levels deep under 10,000 × 200 pivot rows, with eviction and layout, within a gross bound of a same-run reference", ({ annotate }) => {
    const groupBy = ["region", "city", "store"];
    const store = createGroupStore<never>(groupBy, BLOCK, true);
    const top = listFor(store, [], null);
    const blocks = GROUPS / BLOCK;
    let stamp = 0;
    const land = (list: ReturnType<typeof listFor<never>>, block: number, answer: ReturnType<typeof answerFor>, keep: (listId: string, block: number) => boolean) => {
      const read = readGroupsAnswer(answer, { start: block * BLOCK, end: (block + 1) * BLOCK }, { topLevel: list.id === "", aggregates: OPTIONS.values }, () => {});
      landPivotGroups(store, list, block, answer, read, OPTIONS, ++stamp, () => {});
      evictPivotCells(store, keep);
    };
    for (let block = 0; block < blocks; block++) land(top, block, answerFor(block), (_, kept) => kept === block || kept === 0);
    const region = [{ columnId: "region", key: "g0" }];
    const city = [...region, { columnId: "city", key: "g0" }];
    const child = { ...answerFor(0), groups: answerFor(0).groups.map((group) => ({ ...group, childCount: BLOCK })), groupCount: BLOCK };
    land(listFor(store, region, BLOCK), 0, child, (_, kept) => kept === 0);
    const open = new Set(["", ...[region, city].map((path) => groupIdOf(path))]);
    const deepest = listFor(store, city, BLOCK);
    const keep = (listId: string, kept: number) => kept === 0 && open.has(listId);
    const answers = Array.from({ length: 12 }, (_, i) => ({ ...answerFor(i), groupCount: BLOCK }));
    let next = 0;
    let length = 0;
    const landAndLayout = () => {
      land(deepest, 0, answers[next++ % answers.length]!, keep);
      length = layoutView(store, (id) => open.has(id), () => undefined).data.length;
    };
    // Copies one block's cells into typed arrays and pushes the view rows once: the floor of any landing.
    const copyFloor = () => {
      const rows: unknown[] = [];
      for (const group of answers[0]!.groups) Float64Array.from(group.pivotCells, (cell) => cell ?? NaN);
      for (let row = 0; row < GROUPS + 2 * BLOCK; row++) rows.push(undefined);
    };
    landAndLayout();
    const { ratio } = fastestRatio(landAndLayout, copyFloor, { rounds: 11 });
    expect(length).toBe(GROUPS + 2 * BLOCK);
    let cells = 0;
    for (const list of store.lists.values()) for (const entry of list.entries) cells += (entry as { cells?: Float64Array } | undefined)?.cells?.length ?? 0;
    expect(cells).toBeLessThanOrEqual(MAX_PIVOT_CELLS);
    expect(deepest.entries.filter(Boolean)).toHaveLength(BLOCK);
    annotate(`landing / copy floor ${ratio.toFixed(2)}`);
    // A gross bound only: clean runs measured 2.59-4.02 under coverage and a landing timed twice 5.12-6.32.
    expect(ratio, "landing / copy floor").toBeLessThan(8);
  });
});
