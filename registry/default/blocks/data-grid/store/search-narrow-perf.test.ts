import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { viewIndexOf } from "./data-write-core";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string; city: string; qty: number };
const columns = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "city", header: "City", accessorKey: "city" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];
const NAMES = ["Bold Bear", "Swift Wolf", "Quick Lion", "bold eagle", "Silent Tiger", "Eager Bear"];
const CITIES = ["Oslo", "Bern", "Boston", "Lisbon"];

function rowsOf(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: NAMES[(i * 7) % NAMES.length]!, city: CITIES[(i * 3) % CITIES.length]!, qty: (i * 37) % 101 }));
}

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());

function mount(data: Row[], extra: Partial<InternalSyncProps> = {}) {
  const base = { defaultData: data, columns, getRowId: (r: unknown) => (r as Row).id, ...extra } as unknown as InternalSyncProps; // a test seed of the internal props
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  return store;
}

describe("a search that extends the last one", () => {
  it("tests only the shown rows, so it costs a fraction of a rebuild", () => {
    const store = mount(rowsOf(200_000));
    const { actions } = store.getState();
    let narrowMs = Number.POSITIVE_INFINITY;
    let rebuildMs = Number.POSITIVE_INFINITY;
    for (let round = 0; round < 12; round++) {
      // "qu" keeps a sixth of the rows; "qui" tests that sixth again.
      actions.setSearchText("qu");
      let start = performance.now();
      actions.setSearchText("qui");
      if (round >= 2) narrowMs = Math.min(narrowMs, performance.now() - start);
      start = performance.now();
      viewIndexOf(store.getState());
      if (round >= 2) rebuildMs = Math.min(rebuildMs, performance.now() - start);
    }
    // Idle: about 0.1x; a full rebuild per search measured 1x.
    expect(narrowMs / rebuildMs, `narrow ${narrowMs.toFixed(2)} ms, rebuild ${rebuildMs.toFixed(2)} ms`).toBeLessThan(0.6);
  });
});
