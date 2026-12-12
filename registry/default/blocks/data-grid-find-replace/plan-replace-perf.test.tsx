import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { DataGridProvider, useDataGridApi, type AnyColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { planReplace } from "./plan-replace";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const ROWS = 100_000;
const COLUMN_IDS = Array.from({ length: 10 }, (_, i) => `c${i}`);
const columns = COLUMN_IDS.map((id) => ({ id, header: id, accessorKey: id })) as AnyColumnDef[];

type Row = Record<string, string>;

function makeRows(): Row[] {
  return Array.from({ length: ROWS }, (_, r) => {
    const row: Row = { id: String(r) };
    for (const id of COLUMN_IDS) row[id] = `value ${r} ${id}`;
    return row;
  });
}

function wrapperFor(data: Row[]) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={data} columns={columns} getRowId={(r: unknown) => (r as Row)["id"]!}>
        {children}
      </DataGridProvider>
    );
  };
}

function useHarness() {
  const api = useDataGridApi();
  return { actions: api.actions, store: api.store };
}

function plainScanMs(data: Row[], needle: string): number {
  return bestMs(() => {
    let hits = 0;
    for (const row of data) for (const id of COLUMN_IDS) if (row[id]!.includes(needle)) hits++;
    return hits;
  }, 3);
}

describe("find and replace performance at 100k rows", () => {
  it("scans every cell without a match within budget", () => {
    const data = makeRows();
    const reference = plainScanMs(data, "zzz-not-found");
    const { result } = renderHook(useHarness, { wrapper: wrapperFor(data) });
    const state = result.current.store.getState();
    const plan = planReplace(state, "zzz-not-found", "x", {});
    const elapsed = bestMs(() => planReplace(state, "zzz-not-found", "x", {}), 3);
    expect(plan.patches).toHaveLength(0);
    expect(elapsed).toBeLessThan(budget({ floor: 300, cap: 700, k: SCAN_K, reference }));
  });

  it("plans and writes 10,000 replacements within budget", () => {
    const data = makeRows();
    const reference = plainScanMs(data, "value 1");
    const { result } = renderHook(useHarness, { wrapper: wrapperFor(data) });
    const state = result.current.store.getState();
    const plan = planReplace(state, "value 1", "item 1", { replaceAllLimit: 10_000 });
    const planned = bestMs(() => planReplace(state, "value 1", "item 1", { replaceAllLimit: 10_000 }), 3);
    expect(plan.patches).toHaveLength(10_000);
    expect(plan.remaining).toBe(true);
    // An untimed write of other values to the same cells, so the timed write is warm and still changes every cell.
    act(() => void result.current.actions.updateCells(plan.patches.map((patch) => ({ ...patch, value: "warm" })), { source: "replace", reorder: "defer" }));
    let applied = 0;
    const writeStart = performance.now();
    act(() => {
      applied = result.current.actions.updateCells(plan.patches, { source: "replace", reorder: "defer" }).applied;
    });
    const written = performance.now() - writeStart;
    expect(applied).toBe(10_000);
    expect(planned + written).toBeLessThan(budget({ floor: 120, cap: 250, k: REPLACE_K, reference }));
  });
});

const SCAN_K = 20;
const REPLACE_K = 8;
