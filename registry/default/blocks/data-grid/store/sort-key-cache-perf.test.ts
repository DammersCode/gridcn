import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

import { bestMs } from "../test/perf-budget.test-helper";

afterEach(() => vi.unstubAllEnvs());

type Row = { id: string; n: number | null; t: string | null; u: unknown; a: number; b: number; c: number; d: number };
const columns = [
  { id: "n", header: "N", accessorKey: "n", type: "number" },
  { id: "t", header: "T", accessorKey: "t", type: "text" },
  { id: "u", header: "U", accessorKey: "u" },
  ...["a", "b", "c", "d"].map((id) => ({ id, header: id, accessorKey: id, type: "number" })),
];
const WORDS = ["pear", "Apple", "fig", "apple", "Österreich", "item 10", "item 9"];

function rowsOf(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    n: i % 11 === 0 ? null : i % 13 === 0 ? Number.NaN : ((i * 37) % 50) - 25.5,
    t: i % 7 === 0 ? null : i % 9 === 0 ? "" : (WORDS[(i * 5) % WORDS.length] ?? ""),
    u: i % 5 === 0 ? null : (i * 3) % 17,
    a: i % 3,
    b: i % 4,
    c: i % 5,
    d: i % 6,
  }));
}

function mount(data: Row[], extra: Record<string, unknown> = {}) {
  const base = { defaultData: data, columns, getRowId: (r: unknown) => (r as Row).id, ...extra } as unknown as InternalSyncProps; // the test rows are erased at the store boundary
  const store = createDataGridStore(base);
  const internal = getInternalActions(store);
  internal._syncConfig(base);
  internal._syncProps(base);
  internal._armWrites();
  return { store, internal };
}

describe("kept sort keys", () => {
  it("make a direction change of 100k distinct texts at least 3x faster than the first sort of the same run", () => {
    vi.stubEnv("NODE_ENV", "production"); // the dev check rebuilds kept keys on purpose
    const data = rowsOf(100_000).map((row, i) => ({ ...row, t: `item-${(i * 7919) % 100_003}` }));
    const dirs = ["asc", "desc"] as const;
    const first = bestMs(() => mount(data.slice()).store.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]), 3);
    const { store } = mount(data);
    store.getState().actions.setSortState([{ columnId: "t", direction: "asc" }]);
    let turn = 0;
    const change = bestMs(() => store.getState().actions.setSortState([{ columnId: "t", direction: dirs[++turn % 2] ?? "asc" }]), 5);
    expect(first / change).toBeGreaterThan(3);
  });
});
