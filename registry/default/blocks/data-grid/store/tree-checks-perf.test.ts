import { describe, expect, it } from "vitest";
import { bestMs, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { createDataGridStore } from "./create-store";
import { EXPANDED } from "./group-state";
import type { CheckRule } from "./checked-rows";
import type { FilterNode } from "../types";
import type { InternalSyncProps } from "./types";

type Row = { id: string; parent: string | null; name: string };
const columns = [{ id: "name", header: "Name", accessorKey: "name" }];

function make(rows: Row[], extra: Partial<InternalSyncProps> = {}) {
  const init = { defaultData: rows, columns, getRowId: (row: Row) => row.id, getParentId: (row: Row) => row.parent, tree: treeData, checkSubtree: true, defaultExpanded: EXPANDED, ...extra } as unknown as InternalSyncProps; // a test seed of the internal props
  return createDataGridStore(init);
}

const wide = (count: number, parents: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: `r${i}`, parent: i < parents ? null : `r${i % parents}`, name: `name ${(i * 7919) % count}` }));

/** Rows hang `depth` deep: each row's parent sits `count / depth` rows before it. */
const chains = (count: number, depth: number): Row[] => {
  const stride = count / depth;
  return Array.from({ length: count }, (_, i) => ({ id: `r${i}`, parent: i < stride ? null : `r${i - stride}`, name: `n${i}` }));
};

const toggles = (store: ReturnType<typeof make>, rowId: string) => {
  let checked = false;
  return () => {
    checked = !checked;
    store.getState().actions.setRowChecked(rowId, checked);
  };
};

describe("tree checkboxes at scale", () => {
  it("a parent toggle at 100k rows, 10k parents costs a fraction of a tree grid build", () => {
    const rows = wide(100_000, 10_000);
    const store = make(rows);
    const toggle = toggles(store, "r1");
    toggle();
    expect(store.getState().treeChecks?.checked.length).toBe(10);
    const ratio = pairedMedian(
      () => make(rows),
      () => { for (let i = 0; i < 4; i++) toggle(); },
      (buildMs, toggleMs) => toggleMs / 4 / buildMs,
      5,
    );
    // Idle runs measured 0.1; a sort of the row ids per toggle measured 0.5.
    expect(ratio, "toggle / grid build").toBeLessThan(0.35);
  }, 60_000);

  it("keeps checks through a filter change at about the cost of the plain filter change", () => {
    const rows = wide(100_000, 10_000);
    const checkedStore = make(rows, { checkedRowsLifetime: "across-filters" });
    const plainStore = make(rows, { checkedRowsLifetime: "across-filters" });
    checkedStore.getState().actions.setAllRowsChecked(true);
    const filters: FilterNode[][] = [[{ columnId: "name", operator: "contains", value: "9" } as FilterNode], []];
    let round = 0;
    const ratio = pairedMedian(
      () => plainStore.getState().actions.setFilters(filters[round % 2]!),
      () => checkedStore.getState().actions.setFilters(filters[round++ % 2]!),
      (plainMs, checkedMs) => checkedMs / plainMs,
      6,
    );
    expect(checkedStore.getState().treeChecks).not.toBeNull();
    // Idle runs measured 1.7; a quadratic walk over the hidden checked rows measured 120.
    expect(ratio, "filter change with checks / plain filter change").toBeLessThan(4);
  }, 60_000);

  it("a toggle under a 10,000-deep chain with 5,000 decisions costs about what it costs in a 10-deep tree", () => {
    const count = 10_000;
    const perToggle = (depth: number) => {
      const store = make(chains(count, depth));
      store.getState().actions.setRowChecked("r0", true);
      const base = store.getState().treeChecks!;
      const decisions: CheckRule["decisions"] = new Map(Array.from({ length: count / 2 }, (_, k) => [`r${2 * k}`, ((k % 2) as 0 | 1)]));
      store.setState({ treeChecks: { ...base, decisions } });
      const toggle = toggles(store, `r${count - 1}`);
      return bestMs(toggle, 7);
    };
    const fanMs = perToggle(10);
    const chainMs = perToggle(count);
    // Idle runs measured 2; a walk to the root for each row measured 230.
    expect(chainMs / fanMs, `chain ${chainMs.toFixed(2)} ms, 10-deep ${fanMs.toFixed(2)} ms`).toBeLessThan(4);
  }, 60_000);
});
