import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildViewIndex } from "../sort-filter/build-view-index";
import { fullViewOf, viewSorts } from "./compute";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import { buildDictionary, dictionaryCount, MAX_DICTIONARY_VALUES } from "./search-columns";
import { MAX_CACHED_VIEWS, searchViewCount } from "./search-view-cache";
import { textAccessorFor } from "./text-accessor";
import { viewFiltersOf } from "./view-filters";
import type { InternalSyncProps } from "./types";
import { bestMs } from "../test/perf-budget.test-helper";

type Row = { id: string; text: unknown; num: unknown; flag: unknown; pick: unknown; when: unknown; calc: string };
const CHOICES = [{ value: "v1", label: "Cherry" }, { value: "v2", label: "Plum" }, { value: "v3", label: "Fig" }];
const columns = [
  { id: "text", header: "Text", accessorKey: "text" },
  { id: "num", header: "Num", accessorKey: "num", type: "number" },
  { id: "flag", header: "Flag", accessorKey: "flag", type: "checkbox" },
  { id: "pick", header: "Pick", accessorKey: "pick", type: "select", options: { choices: CHOICES } },
  { id: "when", header: "When", accessorKey: "when" },
  { id: "calc", header: "Calc", accessorFn: (row: unknown) => { if ((row as Row).calc === "boom") throw new Error("boom"); return (row as Row).calc; } },
];
const TEXTS = ["Bold Bear", "swift wolf", "", null, undefined, "BOLD", "Quick Lion", "b"];
const NUMS = [0, -0, 1.5, 42, NaN, null, "7"];
const PICKS = ["v1", "v2", "v3", "v9", null];
const WHENS = [new Date(2020, 0, 5), new Date(2021, 5, 9), "2020-01-05", null];
const NEEDLES = ["b", "bo", "bold", "sw", "0", "-0", "cherry", "yes", "2020", "ch", "", " bo ", "42", "BOLD", "x"];

let frames: (() => void)[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());

function rowsOf(count: number, pick: (options: readonly unknown[]) => unknown): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${i}`, text: pick(TEXTS), num: pick(NUMS), flag: pick([true, false, null]), pick: pick(PICKS), when: pick(WHENS), calc: pick(["bolt", "boom", "plain"]) as string }));
}

function mount(data: Row[]) {
  const base = { defaultData: data, columns, getRowId: (r: unknown) => (r as Row).id } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  const internal = getInternalActions(store);
  internal._syncConfig(base);
  internal._syncProps(base);
  internal._armWrites();
  return { store, internal };
}

/** The view a full scan of every cell gives: the accessor without its column scan. */
function fullScanView(s: ReturnType<ReturnType<typeof createDataGridStore>["getState"]>): number[] {
  const accessor = { ...textAccessorFor(s.columns, s.data, s.cellTypes, s.dataWrite), searchRows: undefined };
  return buildViewIndex(s.data.length, accessor, { sorts: viewSorts(s.sortMode, s.sortState), filters: viewFiltersOf(s) });
}

describe("the column scan of a search", () => {
  it("gives the rows a full scan of every cell gives, across queries, options, edits, sorts, and filters", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 31 - 1 }), fc.integer({ min: 1, max: 120 }), (seed, count) => {
        let state = seed;
        const rand = () => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
        const pick = <T,>(options: readonly T[]): T => options[Math.floor(rand() * options.length)] as T;
        const { store } = mount(rowsOf(count, pick));
        for (let step = 0; step < 40; step++) {
          const { actions } = store.getState();
          const roll = rand();
          if (roll < 0.1) actions.setColumnHidden(pick(["num", "pick", "calc"]), rand() < 0.5);
          else if (roll < 0.2) actions.setSortState(rand() < 0.4 ? [] : [{ columnId: pick(["text", "num"]), direction: pick(["asc", "desc"] as const) }]);
          else if (roll < 0.28) actions.setFilterState(rand() < 0.5 ? [] : [{ columnId: "pick", operator: "contains", value: "v" }]);
          else if (roll < 0.4) void actions.updateCells([{ rowId: `r${Math.floor(rand() * count)}`, columnId: "text", value: pick(TEXTS) }], { source: "edit" });
          actions.setSearchText(pick(NEEDLES), { matchCase: rand() < 0.3, wholeCell: rand() < 0.3 });
          const s = store.getState();
          if (s.viewStale) continue;
          expect(fullViewOf(s.viewIndex), `step ${step} "${s.searchText}"`).toEqual(fullScanView(s));
        }
      }),
      { numRuns: 25 },
    );
  });

  it.each([
    ["a zero of either sign", "0", ["r1", "r2"]],
    ["a label of a select column", "cherry", ["r3"]],
    ["an empty cell does not match", "x", []],
  ])("matches %s", (_, needle, ids) => {
    const data: Row[] = [
      { id: "r0", text: null, num: 5, flag: null, pick: null, when: null, calc: "plain" },
      { id: "r1", text: null, num: 0, flag: null, pick: null, when: null, calc: "plain" },
      { id: "r2", text: null, num: -0, flag: null, pick: null, when: null, calc: "plain" },
      { id: "r3", text: null, num: 5, flag: null, pick: "v1", when: null, calc: "plain" },
    ];
    const { store } = mount(data);
    store.getState().actions.setSearchText(needle);
    const s = store.getState();
    expect([...fullViewOf(s.viewIndex)].map((row) => (data[row] as Row).id)).toEqual(ids);
  });
});

describe("search column dictionaries", () => {
  it("fall back to reading cells when a column has too many distinct values or a non-primitive cell", () => {
    expect(buildDictionary(MAX_DICTIONARY_VALUES + 1, (row) => row)).toBeNull();
    expect(buildDictionary(3, (row) => (row === 1 ? new Date(0) : "a"))).toBeNull();
    expect(buildDictionary(4, (row) => (row % 2 === 0 ? -0 : 0))?.values).toEqual([-0, 0]);
  });

  it("are dropped on unmount and rebuilt lazily after the grid arms again", () => {
    const data = rowsOf(50, (options) => options[0]);
    const { store, internal } = mount(data);
    const ctx = store.getState().dataWrite;
    store.getState().actions.setSearchText("bold");
    expect(dictionaryCount(ctx)).toBeGreaterThan(0);
    expect(searchViewCount(ctx)).toBeGreaterThan(0);
    internal._disposeWrites();
    expect(dictionaryCount(ctx)).toBe(0);
    expect(searchViewCount(ctx)).toBe(0);
    internal._armWrites();
    store.getState().actions.setSearchText("bol");
    expect(fullViewOf(store.getState().viewIndex)).toEqual(fullScanView(store.getState()));
  });

  it("keep views of at most the cap while a user types many searches", () => {
    const { store } = mount(rowsOf(60, (options) => options[Math.floor(Math.random() * options.length)]));
    for (const needle of NEEDLES) store.getState().actions.setSearchText(needle);
    expect(searchViewCount(store.getState().dataWrite)).toBeLessThanOrEqual(MAX_CACHED_VIEWS);
  });

  it("serve a search typed before from the kept view", () => {
    const { store } = mount(rowsOf(80, (options) => options[Math.floor(Math.random() * options.length)]));
    const { actions } = store.getState();
    actions.setSearchText("bo");
    const first = store.getState().viewIndex;
    actions.setSearchText("bold");
    actions.setSearchText("bo");
    expect(store.getState().viewIndex).toBe(first);
  });
});

describe("search scale", () => {
  const dataOf = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, text: `${["Bold", "Swift", "Quick"][i % 3]} ${["Bear", "Wolf", "Lion", "Eagle"][i % 4]}`, num: i % 97, flag: i % 2 === 0, pick: PICKS[i % 5], when: `2020-0${(i % 9) + 1}-05`, calc: "plain" })) as Row[];
  const needles = ["sw", "qu", "ea", "li", "ol", "wo", "ge", "lo", "ar", "ic", "if", "ig"];

  function scanTimes(count: number) {
    const data = dataOf(count);
    const scope = {};
    const rows = Array.from({ length: count }, (_, i) => i);
    const dictionaryScan = textAccessorFor(columns, data, undefined, scope);
    const fullScan = { ...textAccessorFor(columns, data, undefined, scope), searchRows: undefined };
    const matcherFor = (needle: string) => (text: string) => text.toLowerCase().includes(needle);
    let next = 0;
    dictionaryScan.searchRows?.(columns.map((c) => c.id), matcherFor("zz"), rows);
    const fast = bestMs(() => dictionaryScan.searchRows?.(columns.map((c) => c.id), matcherFor(needles[next++ % needles.length] as string), rows), 6);
    const slow = bestMs(() => {
      const test = matcherFor(needles[next++ % needles.length] as string);
      return rows.filter((row) => columns.some((c) => test(fullScan.getSearchText?.(row, c.id) ?? "")));
    }, 6);
    return { fast, slow };
  }

  it("scans new needles over dictionaries faster than reading every cell, and in linear time", () => {
    const small = scanTimes(1_000);
    const large = scanTimes(100_000);
    expect(large.fast / large.slow, `fast ${large.fast.toFixed(1)} ms, full ${large.slow.toFixed(1)} ms`).toBeLessThan(0.5);
    expect(large.fast / Math.max(small.fast, 0.01), `1k ${small.fast.toFixed(3)} ms, 100k ${large.fast.toFixed(1)} ms`).toBeLessThan(400);
  });
});
