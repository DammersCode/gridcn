import fc from "fast-check";
import { vi, describe, expect, it } from "vitest";
import { cellTypes as builtinCellTypes } from "../cell-types/cell-types";
import type { FilterJoinOperator, FilterSpec, SortSpec } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

type Row = { id: string; name: string | null; qty: number | null; tier: string | null; note?: unknown };

const RUNS = { seed: 20261207, numRuns: 300 };
const NAMES = ["alpha", "Alpha", "alp", "beta", "item 2", "item 10", "Zoë", null];
const TIERS = ["gold", "silver", "bronze"];

const columns = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  { id: "tier", header: "Tier", accessorKey: "tier", type: "select", options: { choices: TIERS.map((value) => ({ value, label: value })) } },
  { id: "score", header: "Score", accessorFn: (row: Row) => (row.qty ?? 0) * 2 + (row.tier === "gold" ? 1 : 0), type: "number" },
  // writes the qty field through a column that reads another field
  { id: "setQty", header: "Set qty", accessorKey: "note", type: "number", setValue: (row: Row, value: unknown): Row => ({ ...row, note: value, qty: typeof value === "number" ? value : null }) },
];

const nameArb = fc.constantFrom(...NAMES);
const qtyArb = fc.option(fc.integer({ min: -3, max: 3 }), { nil: null });
const tierArb = fc.option(fc.constantFrom(...TIERS), { nil: null });
const rowArb = fc.record({ name: nameArb, qty: qtyArb, tier: tierArb });
// 300 rows reach the keyed sort path, which starts at 256 rows
const dataArb = fc
  .oneof({ arbitrary: fc.array(rowArb, { maxLength: 30 }), weight: 4 }, { arbitrary: fc.array(rowArb, { minLength: 300, maxLength: 310 }), weight: 1 })
  .map((rows) => rows.map((row, i): Row => ({ id: `r${i}`, ...row })));

const sortArb: fc.Arbitrary<SortSpec[]> = fc.uniqueArray(
  fc.record({ columnId: fc.constantFrom("name", "qty", "tier", "score"), direction: fc.constantFrom("asc" as const, "desc" as const) }),
  { maxLength: 2, selector: (s) => s.columnId },
);
const filterArb: fc.Arbitrary<FilterSpec[]> = fc.array(
  fc.oneof(
    fc.record({ columnId: fc.constant("name"), operator: fc.constantFrom("contains", "startsWith", "equals"), value: fc.constantFrom("a", "al", "item", "Z") }),
    fc.record({ columnId: fc.constantFrom("qty", "score"), operator: fc.constantFrom("gt", "lte", "equals"), value: fc.constantFrom("0", "1", "-1") }),
    fc.record({ columnId: fc.constantFrom("name", "qty", "tier"), operator: fc.constantFrom("empty", "notEmpty") }),
    fc.record({ columnId: fc.constant("tier"), operator: fc.constant("isAnyOf"), value: fc.subarray(TIERS) }),
  ),
  { maxLength: 2 },
);

type Step =
  | { kind: "sort"; sorts: SortSpec[] }
  | { kind: "filter"; filters: FilterSpec[] }
  | { kind: "join"; join: FilterJoinOperator }
  | { kind: "search"; text: string }
  | { kind: "update"; patches: { pick: number; columnId: string; value: unknown }[]; reorder: "immediate" | "defer" | "never" }
  | { kind: "delete"; picks: number[] }
  | { kind: "duplicate"; picks: number[] }
  | { kind: "insert"; at: number; position: "above" | "below" }
  | { kind: "reconcile" }
  | { kind: "resend"; spec: "sorts" | "filters" };

const pickArb = fc.nat({ max: 1000 });
const patchArb = fc.oneof(
  fc.record({ pick: pickArb, columnId: fc.constant("name"), value: nameArb }),
  fc.record({ pick: pickArb, columnId: fc.constant("qty"), value: qtyArb }),
  fc.record({ pick: pickArb, columnId: fc.constant("tier"), value: tierArb }),
  fc.record({ pick: pickArb, columnId: fc.constant("setQty"), value: qtyArb }),
);
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant("sort" as const), sorts: sortArb }),
  fc.record({ kind: fc.constant("filter" as const), filters: filterArb }),
  fc.record({ kind: fc.constant("join" as const), join: fc.constantFrom("and" as const, "or" as const) }),
  ...Array.from({ length: 3 }, () =>
    fc.record({ kind: fc.constant("search" as const), text: fc.constantFrom("", "", "", "a", "al", "alp", "alpha", "item", "item 1", "o", "gold") }),
  ),
  ...Array.from({ length: 4 }, () =>
    fc.record({ kind: fc.constant("update" as const), patches: fc.array(patchArb, { minLength: 1, maxLength: 6 }), reorder: fc.constantFrom("immediate" as const, "defer" as const, "never" as const) }),
  ),
  fc.record({ kind: fc.constant("delete" as const), picks: fc.array(pickArb, { minLength: 1, maxLength: 3 }) }),
  fc.record({ kind: fc.constant("duplicate" as const), picks: fc.array(pickArb, { minLength: 1, maxLength: 2 }) }),
  fc.record({ kind: fc.constant("insert" as const), at: pickArb, position: fc.constantFrom("above" as const, "below" as const) }),
  fc.constant({ kind: "reconcile" as const }),
  ...Array.from({ length: 3 }, () => fc.record({ kind: fc.constant("resend" as const), spec: fc.constantFrom("sorts" as const, "filters" as const) })),
);

function makeStore(data: readonly Row[]) {
  let made = 0;
  return createDataGridStore({
    defaultData: data,
    columns,
    getRowId: (row: Row) => row.id,
    cellTypes: builtinCellTypes,
    searchMode: "filter",
    createRow: (): Row => ({ id: `n${made++}`, name: null, qty: null, tier: null }),
    duplicateRow: (row: Row): Row => ({ ...row, id: `${row.id}c${made++}` }),
  } as unknown as InternalSyncProps);
}
type Store = ReturnType<typeof makeStore>;

const rowsOf = (store: Store) => store.getState().data as readonly Row[];
const idAt = (store: Store, pick: number) => rowsOf(store)[pick % rowsOf(store).length]?.id ?? "";
const viewIds = (store: Store) => store.getState().viewIndex.map((i) => rowsOf(store)[i]?.id);

function run(store: Store, step: Step): void {
  const { actions } = store.getState();
  const length = rowsOf(store).length;
  switch (step.kind) {
    case "sort":
      return actions.setSorts(step.sorts);
    case "filter":
      return actions.setFilters(step.filters);
    case "join":
      return actions.setFilterJoin(step.join);
    case "search":
      return actions.setSearch(step.text);
    case "update":
      if (length > 0) {
        const patches = step.patches.map((p) => ({ rowId: idAt(store, p.pick), columnId: p.columnId, value: p.value }));
        actions.updateCells(patches, { source: "stream", reorder: step.reorder });
      }
      return;
    case "delete":
      if (length > 0) actions.deleteRows(step.picks.map((p) => idAt(store, p)));
      return;
    case "duplicate":
      if (length > 0) actions.duplicateRows(step.picks.map((p) => idAt(store, p)));
      return;
    case "insert": {
      const shown = store.getState().viewIndex.length;
      if (shown > 0) actions.insertRow(step.at % shown, step.position);
      return;
    }
    case "reconcile":
      return actions.reconcileView();
    case "resend": {
      // a controlled spec re-creates equal arrays on every render
      const { sortState, filterState } = store.getState();
      return step.spec === "sorts" ? actions.setSorts(structuredClone(sortState)) : actions.setFilters(structuredClone(filterState));
    }
  }
}

// the view columns each patch column can move: score reads qty and tier, setQty writes qty
const MOVES: Record<string, readonly string[]> = { name: ["name"], qty: ["qty", "score"], tier: ["tier", "score"], setQty: ["setQty", "qty", "score"] };

// "never" is replayed only when honest; a defer write that moves a view column only through a field goes immediate, around the bug pinned below
function honest(store: Store, step: Step): Step {
  if (step.kind !== "update" || step.reorder === "immediate") return step;
  const { sortState, filterState, searchText } = store.getState();
  const viewColumns = new Set([...sortState.map((s) => s.columnId), ...filterState.flatMap((f) => ("columnId" in f ? [f.columnId] : []))]);
  const named = step.patches.some((p) => viewColumns.has(p.columnId));
  const moves = named || step.patches.some((p) => MOVES[p.columnId]?.some((id) => viewColumns.has(id)));
  if (moves && !named) return { ...step, reorder: "immediate" };
  return step.reorder === "never" && (moves || searchText !== "") ? { ...step, reorder: "defer" } : step;
}

function freshViewIds(store: Store) {
  const s = store.getState();
  const fresh = makeStore(rowsOf(store));
  const { actions } = fresh.getState();
  actions.setFilterJoin(s.filterJoin);
  actions.setFilters(s.filterState);
  actions.setSorts(s.sortState);
  actions.setSearch(s.searchText);
  return viewIds(fresh);
}

// a "defer" or "never" write holds rows in place until a sort, filter, join, or search change or reconcileView; an unchanged join or search text is no change
const SETTLING = new Set<Step["kind"]>(["sort", "filter", "join", "search", "reconcile", "resend"]);

describe("view path independence", () => {
  it("any sequence of spec changes, cell writes, and row operations ends on the view a fresh grid builds from the final data and spec", () => {
    fc.assert(
      fc.property(dataArb, sortArb, filterArb, fc.array(stepArb, { maxLength: 16 }), (data, sorts, filters, steps) => {
        const store = makeStore(data);
        store.getState().actions.setSorts(sorts);
        store.getState().actions.setFilters(filters);
        let held = false;
        steps.forEach((step, i) => {
          const { filterJoin, searchText } = store.getState();
          const unchanged = (step.kind === "join" && step.join === filterJoin) || (step.kind === "search" && step.text === searchText);
          const replayed = honest(store, step);
          run(store, replayed);
          if (SETTLING.has(step.kind) && !unchanged) held = false;
          if (replayed.kind === "update" && replayed.reorder !== "immediate") held = true;
          if (!held) expect(viewIds(store), `after step ${i} (${step.kind})`).toEqual(freshViewIds(store));
        });
        store.getState().actions.reconcileView();
        expect(viewIds(store)).toEqual(freshViewIds(store));
      }),
      RUNS,
    );
  });
});

describe("a deferred write that moves a sort column only through a field it reads", () => {
  const derived = [
    { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    { id: "score", header: "Score", accessorFn: (row: Row) => (row.qty ?? 0) * 2, type: "number" },
    columns[4],
  ];
  function sortedAfterWrite(sortColumn: string, patchColumn: string, reorder: "defer" | "frame" | "immediate") {
    const store = createDataGridStore({ defaultData: [{ id: "a", qty: 1 }, { id: "b", qty: 2 }, { id: "c", qty: 3 }], columns: derived, getRowId: (row: Row) => row.id, cellTypes: builtinCellTypes } as unknown as InternalSyncProps);
    store.getState().actions.setSorts([{ columnId: sortColumn, direction: "asc" }]);
    store.getState().actions.updateCells([{ rowId: "a", columnId: patchColumn, value: 9 }], { source: "stream", reorder });
    store.getState().actions.reconcileView();
    return viewIds(store).join("");
  }
  it("marks the view stale after an edit of a field a derived sort column reads, and re-places the row on reconcileView", () => {
    const store = createDataGridStore({ defaultData: [{ id: "a", qty: 1 }, { id: "b", qty: 2 }, { id: "c", qty: 3 }], columns: derived, getRowId: (row: Row) => row.id, cellTypes: builtinCellTypes } as unknown as InternalSyncProps);
    store.getState().actions.setSorts([{ columnId: "score", direction: "asc" }]);
    store.getState().actions.commitCellValue({ rowId: "a", columnId: "qty" }, 9);
    expect(store.getState().viewStale).toBe(true);
    store.getState().actions.reconcileView();
    expect(viewIds(store).join("")).toBe("bca");
  });

  it("re-places the row at once with reorder immediate", () => {
    for (const [sortColumn, patchColumn] of [["score", "qty"], ["qty", "setQty"], ["score", "setQty"]] as const) expect(sortedAfterWrite(sortColumn, patchColumn, "immediate")).toBe("bca");
  });
  for (const [sortColumn, patchColumn] of [["score", "qty"], ["qty", "setQty"], ["score", "setQty"]] as const) {
    for (const reorder of ["defer", "frame"] as const) {
      it(`re-places the row on reconcileView: sort ${sortColumn}, write ${patchColumn}, ${reorder}`, () => {
        expect(sortedAfterWrite(sortColumn, patchColumn, reorder)).toBe("bca");
      });
    }
  }
});
