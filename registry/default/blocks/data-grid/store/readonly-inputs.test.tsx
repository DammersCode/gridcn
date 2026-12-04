import { describe, expectTypeOf, it } from "vitest";
import type { FilterNode, SortSpec } from "../data-grid";
import type { DataGridSyncProps } from ".";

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
    expectTypeOf<Parameters<NonNullable<Props["onSortChange"]>>[0]>().toEqualTypeOf<SortSpec[]>();
    expectTypeOf<Parameters<NonNullable<Props["onFilterChange"]>>[0]>().toEqualTypeOf<FilterNode[]>();
  });
});
