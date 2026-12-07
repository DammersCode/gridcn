import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cellTypes as builtinCellTypes } from "../cell-types/cell-types";
import type { FilterJoinOperator, FilterSpec, SortSpec } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string | null; qty: number | null; tier: string | null };

const RUNS = { seed: 20261207, numRuns: 150 };
const NAMES = ["alpha", "Alpha", "alp", "beta", "item 2", "item 10", "Zoë", null];
const TIERS = ["gold", "silver", "bronze"];

const columns = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  { id: "tier", header: "Tier", accessorKey: "tier", type: "select", options: { choices: TIERS.map((value) => ({ value, label: value })) } },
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
  fc.record({ columnId: fc.constantFrom("name", "qty", "tier"), direction: fc.constantFrom("asc" as const, "desc" as const) }),
  { maxLength: 2, selector: (s) => s.columnId },
);
const filterArb: fc.Arbitrary<FilterSpec[]> = fc.array(
  fc.oneof(
    fc.record({ columnId: fc.constant("name"), operator: fc.constantFrom("contains", "startsWith", "equals"), value: fc.constantFrom("a", "al", "item", "Z") }),
    fc.record({ columnId: fc.constant("qty"), operator: fc.constantFrom("gt", "lte", "equals"), value: fc.constantFrom("0", "1", "-1") }),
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
  | { kind: "reconcile" };

const pickArb = fc.nat({ max: 1000 });
const patchArb = fc.oneof(
  fc.record({ pick: pickArb, columnId: fc.constant("name"), value: nameArb }),
  fc.record({ pick: pickArb, columnId: fc.constant("qty"), value: qtyArb }),
  fc.record({ pick: pickArb, columnId: fc.constant("tier"), value: tierArb }),
);
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant("sort" as const), sorts: sortArb }),
  fc.record({ kind: fc.constant("filter" as const), filters: filterArb }),
  fc.record({ kind: fc.constant("join" as const), join: fc.constantFrom("and" as const, "or" as const) }),
  fc.record({ kind: fc.constant("search" as const), text: fc.constantFrom("", "a", "al", "alp", "alpha", "item", "item 1", "o", "gold") }),
  ...Array.from({ length: 4 }, () =>
    fc.record({ kind: fc.constant("update" as const), patches: fc.array(patchArb, { minLength: 1, maxLength: 6 }), reorder: fc.constantFrom("immediate" as const, "defer" as const, "never" as const) }),
  ),
  fc.record({ kind: fc.constant("delete" as const), picks: fc.array(pickArb, { minLength: 1, maxLength: 3 }) }),
  fc.record({ kind: fc.constant("duplicate" as const), picks: fc.array(pickArb, { minLength: 1, maxLength: 2 }) }),
  fc.record({ kind: fc.constant("insert" as const), at: pickArb, position: fc.constantFrom("above" as const, "below" as const) }),
  fc.constant({ kind: "reconcile" as const }),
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
  }
}

// reorder "never" asserts the touched column feeds no sort, filter, or search, so replay only honest uses of it
function honest(store: Store, step: Step): Step {
  if (step.kind !== "update" || step.reorder !== "never") return step;
  const { sortState, filterState, searchText } = store.getState();
  const fed = new Set([...sortState.map((s) => s.columnId), ...filterState.flatMap((f) => ("columnId" in f ? [f.columnId] : []))]);
  return searchText !== "" || step.patches.some((p) => fed.has(p.columnId)) ? { ...step, reorder: "defer" } : step;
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

describe("view path independence", () => {
  it("any sequence of spec changes, cell writes, and row operations ends on the view a fresh grid builds from the final data and spec", () => {
    fc.assert(
      fc.property(dataArb, fc.array(stepArb, { maxLength: 16 }), (data, steps) => {
        const store = makeStore(data);
        for (const step of steps) run(store, honest(store, step));
        store.getState().actions.reconcileView();
        expect(viewIds(store)).toEqual(freshViewIds(store));
      }),
      RUNS,
    );
  });
});
