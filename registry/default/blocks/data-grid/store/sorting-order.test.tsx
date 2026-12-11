import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef, SortSpec } from "../types";
import { DataGridProvider, useDataGridActions, useDataGridSortState } from "../store";

type Row = { id: string; updated: number };
type Order = NonNullable<ColumnDef<Row, unknown>["sortingOrder"]>;

function harness(column: Partial<ColumnDef<Row, unknown>>, defaultColumn?: { sortingOrder: Order }) {
  const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "updated", header: "Updated", accessorKey: "updated", ...column }];
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={[{ id: "a", updated: 1 }]} columns={columns} getRowId={(r) => r.id} defaultColumn={defaultColumn}>
        {children}
      </DataGridProvider>
    );
  }
  return renderHook(() => ({ actions: useDataGridActions(), sortState: useDataGridSortState() }), { wrapper: Wrapper });
}

function clicks(result: ReturnType<typeof harness>["result"], count: number, additive = false): (SortSpec["direction"] | null)[] {
  const seen: (SortSpec["direction"] | null)[] = [];
  for (let i = 0; i < count; i++) {
    act(() => result.current.actions.toggleSort("updated", { additive }));
    seen.push(result.current.sortState[0]?.direction ?? null);
  }
  return seen;
}

describe("sortingOrder", () => {
  it.each([
    { name: "the default", order: undefined, expected: ["asc", "desc", null, "asc"] },
    { name: "descending first", order: ["desc", "asc", null], expected: ["desc", "asc", null, "desc"] },
    { name: "no unsorted step", order: ["asc", "desc"], expected: ["asc", "desc", "asc", "desc"] },
    { name: "an empty list", order: [], expected: ["asc", "desc", null, "asc"] },
    { name: "a leading unsorted step", order: [null, "asc", "desc"], expected: ["asc", "desc", null, "asc"] },
  ] satisfies { name: string; order: Order | undefined; expected: (SortSpec["direction"] | null)[] }[])("cycles a header click through $name", ({ order, expected }) => {
    const { result } = harness(order ? { sortingOrder: order } : {});
    expect(clicks(result, 4)).toEqual(expected);
  });

  it("applies to every column through defaultColumn, and to an additive click", () => {
    const { result } = harness({}, { sortingOrder: ["desc", null] });
    expect(clicks(result, 3, true)).toEqual(["desc", null, "desc"]);
  });

  it("starts at the first entry when the column is sorted in a direction the list leaves out", () => {
    const { result } = harness({ sortingOrder: ["asc", null] });
    act(() => result.current.actions.setSortState([{ columnId: "updated", direction: "desc" }]));
    expect(clicks(result, 1)).toEqual(["asc"]);
  });
});
