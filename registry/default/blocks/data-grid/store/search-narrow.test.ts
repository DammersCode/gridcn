import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { viewIndexOf } from "./data-write-core";
import { fullViewOf } from "./compute";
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

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("a search that extends the last one", () => {
  it.each([
    ["unsorted", {}],
    ["sorted and filtered", { sortState: [{ columnId: "qty", direction: "desc" }], filterState: [{ columnId: "city", operator: "contains", value: "o" }] }],
    ["paged", { pageSize: 7, sortState: [{ columnId: "name", direction: "asc" }] }],
  ] as const)("gives the view a full rebuild gives, %s", (_, extra) => {
    const store = mount(rowsOf(300), extra as Partial<InternalSyncProps>);
    const rand = mulberry32(11);
    const letters = "boldeaswiftr ";
    let text = "";
    for (let step = 0; step < 200; step++) {
      const roll = rand();
      if (roll < 0.6) text += letters[Math.floor(rand() * letters.length)];
      else if (roll < 0.85) text = text.slice(0, -1);
      else text = "";
      const matchCase = rand() < 0.15;
      const { actions, viewIndex } = store.getState();
      const spec = rand();
      // Changes between two searches that a narrowing must not carry over.
      if (spec < 0.05) actions.setColumnHidden("city", rand() < 0.5);
      else if (spec < 0.1) actions.setFilterState(rand() < 0.5 ? [] : [{ columnId: "qty", operator: "gt", value: "40" }]);
      else if (spec < 0.15) actions.setSortState(rand() < 0.5 ? [] : [{ columnId: "city", direction: "asc" }]);
      else if (spec < 0.2 && viewIndex[0] !== undefined) void actions.updateCells([{ rowId: `r${viewIndex[0]}`, columnId: "name", value: NAMES[step % NAMES.length]! }], { source: "edit" });
      actions.setSearchText(text, { matchCase });
      const s = store.getState();
      // A deferred edit keeps its row in place until the next rebuild, by design.
      if (s.viewStale) continue;
      expect(fullViewOf(s.viewIndex), `step ${step} "${text}"`).toEqual(fullViewOf(viewIndexOf(s)));
      expect(s.viewIndex, `step ${step} "${text}" page`).toEqual(viewIndexOf(s));
    }
  });

  it("gives the view a full rebuild gives after an edit that leaves the view stale", () => {
    const store = mount(rowsOf(50));
    const { actions } = store.getState();
    actions.setSearchText("bo");
    const first = store.getState().viewIndex[0]!;
    void actions.updateCells([{ rowId: `r${first}`, columnId: "name", value: "Bolder" }], { source: "edit" });
    actions.setSearchText("bol");
    const s = store.getState();
    expect(s.viewIndex).toEqual(viewIndexOf(s));
  });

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
