import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeSearchMatches } from "./compute";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent?: string | undefined; name: string; city: string; qty: number };
const columns = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "city", header: "City", accessorKey: "city" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", aggregate: "sum" },
  { id: "label", header: "Label", accessorFn: (row: Row) => `${row.name}-${row.qty}` },
];
let frames: (() => void)[] = [];
const flushFrames = () => {
  for (let round = 0; round < 5 && frames.length > 0; round++) {
    const due = frames;
    frames = [];
    for (const run of due) run();
  }
};
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());

function mount(data: Row[], extra: Partial<InternalSyncProps> = {}) {
  const base = { defaultData: data, columns, getRowId: (r: unknown) => (r as Row).id, searchMode: "highlight", ...extra } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  getInternalActions(store)._syncConfig(base);
  getInternalActions(store)._syncProps(base);
  getInternalActions(store)._armWrites();
  const s = () => store.getState();
  const matchedIds = () => s().searchMatches.map((m) => m.rowId).sort();
  return { s, matchedIds };
}

describe("search hits after updateCells", () => {
  const fruit = (): Row[] => [
    { id: "a", name: "apple", city: "Oslo", qty: 1 },
    { id: "b", name: "pear", city: "Oslo", qty: 2 },
    { id: "c", name: "plum", city: "Oslo", qty: 3 },
  ];
  const flip = [
    { rowId: "a", columnId: "name", value: "kiwi" },
    { rowId: "b", columnId: "name", value: "apple" },
  ];
  for (const [label, reorder, extra] of [
    ["never", "never", {}],
    ["defer, which acts as never without a sort", "defer", {}],
    ["defer, a sort on the patched column", "defer", { sortState: [{ columnId: "name", direction: "asc" }] }],
    ["frame", "frame", { sortState: [{ columnId: "name", direction: "asc" }] }],
  ] as const) {
    it(`${label}: the hits follow the new values at once, after a frame, and after reconcileView`, () => {
      const { s, matchedIds } = mount(fruit(), extra as Partial<InternalSyncProps>);
      s().actions.setSearchText("apple");
      expect(matchedIds()).toEqual(["a", "a"]);
      expect(s().actions.updateCells(flip, { source: "stream", reorder }).applied).toBe(2);
      const afterWrite = matchedIds();
      flushFrames();
      const afterFrame = matchedIds();
      s().actions.reconcileView();
      expect({ afterWrite, afterFrame, afterReconcile: matchedIds() }).toEqual({ afterWrite: ["b", "b"], afterFrame: ["b", "b"], afterReconcile: ["b", "b"] });
    });
  }

  it("rescans more than the row limit once at the next frame", () => {
    const rows: Row[] = Array.from({ length: 1200 }, (_, i) => ({ id: `r${i}`, name: i % 3 === 0 ? "ab" : "x", city: "Oslo", qty: i }));
    const { s } = mount(rows);
    s().actions.setSearchText("ab");
    s().actions.updateCells(rows.slice(0, 1001).map((row) => ({ rowId: row.id, columnId: "name", value: row.name === "ab" ? "x" : "ab" })), { source: "stream", reorder: "never" });
    expect(frames).toHaveLength(1);
    flushFrames();
    const state = s();
    expect(state.searchMatches).toEqual(computeSearchMatches(state).searchMatches);
  });

  it("keeps the identity of the hits when a write changes none", () => {
    const { s } = mount(fruit());
    s().actions.setSearchText("apple");
    const before = s().searchMatches;
    s().actions.updateCells([{ rowId: "c", columnId: "city", value: "Rome" }], { source: "stream", reorder: "never" });
    expect(s().searchMatches).toBe(before);
  });

  it("rescans a capped result once at the next frame, and finds a hit past the cap once an earlier hit goes away", () => {
    const rows: Row[] = Array.from({ length: 1001 }, (_, i) => ({ id: `r${i}`, name: "x", city: "z", qty: i }));
    const { s } = mount(rows);
    s().actions.setSearchText("z");
    expect({ capped: s().searchMatchesCapped, last: s().searchMatches.at(-1)?.rowId }).toEqual({ capped: true, last: "r999" });
    s().actions.updateCells([{ rowId: "r0", columnId: "city", value: "y" }], { source: "stream", reorder: "never" });
    s().actions.updateCells([{ rowId: "r1", columnId: "name", value: "y" }], { source: "stream", reorder: "never" });
    expect(frames).toHaveLength(1);
    flushFrames();
    expect({ capped: s().searchMatchesCapped, count: s().searchMatches.length, last: s().searchMatches.at(-1)?.rowId }).toEqual({ capped: false, count: 1000, last: "r1000" });
  });
});

/** Mulberry32: a seeded generator, so a failing case replays. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ["ab", "abc", "b", "ca", "bab", "x", "Ab", "cab"];
const CITIES = ["Oslo", "Bab", "Rome", "Cab"];

describe("search hits after a write equal a full scan", () => {
  const configs: [string, (n: number) => Partial<InternalSyncProps>][] = [
    ["plain", () => ({})],
    ["sorted", () => ({ sortState: [{ columnId: "name", direction: "asc" }] })],
    ["filtered", () => ({ filterState: [{ columnId: "city", operator: "notEquals", value: "Rome" }] })],
    ["paged", () => ({ pageSize: 7, page: 2 })],
    ["grouped", () => ({ groupBy: ["city"] })],
    ["pivot", () => ({ groupBy: ["city"], defaultPivot: { columnIds: ["name"] } })],
    ["tree with closed parents", () => ({ tree: treeData, getParentId: (r: unknown) => (r as Row).parent })],
    ["capped", () => ({})],
  ];
  for (const [label, extra] of configs) {
    it(`${label}: 30 seeds of 25 random writes each`, { timeout: 60_000 }, () => {
      for (let seed = 1; seed <= 30; seed++) {
        const random = rng(seed * 7919 + label.length);
        const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
        const n = label === "capped" ? 700 : 30;
        const rows: Row[] = Array.from({ length: n }, (_, i) => ({
          id: `r${i}`,
          ...(label.startsWith("tree") && i % 5 !== 0 ? { parent: `r${i - (i % 5)}` } : {}),
          name: pick(WORDS),
          city: pick(CITIES),
          qty: Math.floor(random() * 30),
        }));
        const { s } = mount(rows, extra(n));
        s().actions.setSearchText(label === "capped" ? "b" : pick(["ab", "b", "ca", "1"]), { matchCase: random() < 0.3 });
        for (let step = 0; step < 25; step++) {
          const rowId = `r${Math.floor(random() * n)}`;
          const columnId = pick(["name", "city", "qty"] as const);
          const value = columnId === "qty" ? Math.floor(random() * 30) : pick(columnId === "name" ? WORDS : CITIES);
          const kind = random();
          if (kind < 0.25) s().actions.updateCells([{ rowId, columnId, value }], { source: "stream", reorder: "never" });
          else if (kind < 0.5) s().actions.updateCells([{ rowId, columnId, value }, { rowId: `r${Math.floor(random() * n)}`, columnId: "name", value: pick(WORDS) }], { source: "stream" });
          else if (kind < 0.65) s().actions.updateCells([{ rowId, columnId, value }], { source: "stream", reorder: "frame" });
          else if (kind < 0.8) s().actions.commitCellValue({ rowId, columnId }, value);
          else if (kind < 0.9) s().actions.editRows([{ rowId, changes: { [columnId]: value, city: pick(CITIES) } }]);
          else s().actions.reconcileView();
          flushFrames();
          const state = s();
          const full = computeSearchMatches(state);
          const { searchMatches, searchMatchSet, searchMatchRows, searchMatchesCapped } = state;
          expect({ seed, step, searchMatches, searchMatchSet, searchMatchRows, searchMatchesCapped }).toEqual({ seed, step, ...full });
        }
      }
    });
  }
});

describe("a column with searchable: false", () => {
  const rows = (): Row[] => [
    { id: "a", name: "apple", city: "Oslo", qty: 1 },
    { id: "b", name: "pear", city: "Oslo", qty: 2 },
  ];
  const unsearched = columns.map((column) => (column.id === "label" || column.id === "city" ? { ...column, searchable: false } : column));

  it("is not highlighted, also after a write", () => {
    const { s, matchedIds } = mount(rows(), { columns: unsearched } as Partial<InternalSyncProps>);
    s().actions.setSearchText("apple");
    expect(s().searchMatches.map((m) => `${m.rowId}:${m.columnId}`)).toEqual(["a:name"]);
    s().actions.updateCells([{ rowId: "b", columnId: "name", value: "apple" }], { source: "stream", reorder: "never" });
    expect(matchedIds()).toEqual(["a", "b"]);
  });

  it("does not keep rows in a filtering search", () => {
    const { s } = mount(rows(), { columns: unsearched, searchMode: "filter" } as Partial<InternalSyncProps>);
    s().actions.setSearchText("Oslo");
    expect(s().viewIndex).toHaveLength(0);
  });
});
