import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import type { ColumnDef } from "../types";
import { textAccessorFor } from "../store/compute";
import { COLLAPSED, expandedTest } from "../store/group-state";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { buildViewIndex } from "./build-view-index";
import { buildGroupView, type GroupBuildInput } from "./build-group-view";

type Row = { id: string; region: string | null; team?: string; qty: number | string | null };

const columns: ColumnDef<Row, unknown>[] = [
  { id: "region", header: "Region", accessorKey: "region", type: "text" },
  { id: "team", header: "Team", accessorKey: "team", type: "text" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

const rows: Row[] = [
  { id: "1", region: "north", team: "a", qty: 1 },
  { id: "2", region: "south", team: "a", qty: 2 },
  { id: "3", region: "north", team: "b", qty: 3 },
  { id: "4", region: null, team: "a", qty: 4 },
  { id: "5", region: "south", team: "b", qty: null },
  { id: "6", region: "north", team: "a", qty: "x" },
];

const accessorOf = (data: Row[]) => textAccessorFor(columns as never, data, cellTypes as never);

function input(overrides: Partial<GroupBuildInput> & { data?: Row[] } = {}): GroupBuildInput {
  const data = overrides.data ?? rows;
  const accessor = accessorOf(data);
  return { leaves: buildViewIndex(data.length, accessor, { sorts: [], filters: [] }), accessor, groupBy: ["region"], rowAt: (i) => data[i], ...overrides };
}

describe("buildGroupView", () => {
  it("builds 100k rows in 1,000 groups with two levels in linear time", () => {
    const data: Row[] = Array.from({ length: 100_000 }, (_, i) => ({ id: String(i), region: `r${i % 1000}`, team: `t${i % 7}`, qty: i }));
    const plainGroupMs = bestMs(() => {
      const regions = new Map<string, Map<string, number>>();
      for (const row of data) {
        const teams = regions.get(row.region!) ?? new Map<string, number>();
        regions.set(row.region!, teams);
        teams.set(row.team!, (teams.get(row.team!) ?? 0) + (row.qty as number));
      }
      return regions;
    });
    const started = performance.now();
    const view = buildGroupView(input({ data, groupBy: ["region", "team"], aggregates: [{ columnId: "qty", reducer: "sum" }] }), expandedTest(COLLAPSED))!;
    const elapsed = performance.now() - started;
    expect(view.layout.rows.filter((r) => r.depth === 0)).toHaveLength(1000);
    expect(elapsed).toBeLessThan(budget({ floor: 250, cap: 750, k: 25, reference: plainGroupMs }));
  });
});
