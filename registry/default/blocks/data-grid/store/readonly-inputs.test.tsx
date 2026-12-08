import { describe, expectTypeOf, it } from "vitest";
import type { FilterNode, SortSpec } from "../data-grid";
import type { DataGridSyncProps } from ".";
import { fullViewOf, pruneFilterSpecs } from "../data-grid-sdk";

type Props = DataGridSyncProps<{ id: string }>;
const sorts = [{ columnId: "name", direction: "asc" }] as const satisfies readonly SortSpec[];
const filters = [{ columnId: "name", operator: "contains", value: "a" }] as const satisfies readonly FilterNode[];

describe("readonly sort and filter inputs", () => {
  it("takes readonly and mutable arrays as props and seeds", () => {
    expectTypeOf(sorts).toExtend<NonNullable<Props["sortState"]>>();
    expectTypeOf(sorts).toExtend<NonNullable<Props["defaultSortState"]>>();
    expectTypeOf(() => sorts).toExtend<NonNullable<Props["defaultSortState"]>>();
    expectTypeOf(filters).toExtend<NonNullable<Props["filterState"]>>();
    expectTypeOf(filters).toExtend<NonNullable<Props["defaultFilterState"]>>();
    expectTypeOf<SortSpec[]>().toExtend<NonNullable<Props["sortState"]>>();
    expectTypeOf<FilterNode[]>().toExtend<NonNullable<Props["filterState"]>>();
  });

  it("hands mutable arrays to the change callbacks", () => {
    expectTypeOf<Parameters<NonNullable<Props["onSortStateChange"]>>[0]>().toEqualTypeOf<SortSpec[]>();
    expectTypeOf<Parameters<NonNullable<Props["onFilterStateChange"]>>[0]>().toEqualTypeOf<FilterNode[]>();
  });
});

describe("SDK list helpers keep the mutability of their input", () => {
  it("pruneFilterSpecs and fullViewOf return a mutable list for a mutable one and a readonly list for a readonly one", () => {
    const keep = () => true;
    expectTypeOf(pruneFilterSpecs([] as FilterNode[], keep)).toEqualTypeOf<FilterNode[]>();
    expectTypeOf(pruneFilterSpecs(filters, keep)).toEqualTypeOf<readonly FilterNode[]>();
    expectTypeOf(fullViewOf([] as number[])).toEqualTypeOf<number[]>();
    expectTypeOf(fullViewOf([] as readonly number[])).toEqualTypeOf<readonly number[]>();
  });
});
