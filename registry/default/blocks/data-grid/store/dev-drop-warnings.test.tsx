import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string; region: string; city: string; amount: number };

const columns: ColumnDef<Row, unknown>[] = [
  { id: "region", header: "Region", accessorKey: "region" },
  { id: "city", header: "City", accessorKey: "city" },
  { id: "amount", header: "Amount", accessorKey: "amount", type: "number", aggregate: (values) => values.length },
  { id: "year", header: "Year", accessorKey: "city" },
  { id: "tag", header: "Tag", accessorKey: "city" },
  { id: "note", header: "Note", accessorKey: "city", groupable: false },
];

const data: Row[] = [{ id: "r0", region: "EU", city: "Paris", amount: 1 }];

function make(extra: Record<string, unknown>) {
  const props = { data, columns, getRowId: (row: Row) => row.id, ...extra } as unknown as InternalSyncProps;
  return createDataGridStore(props);
}

const warnings = () => vi.mocked(console.warn).mock.calls.map((call) => String(call[0]));

afterEach(() => vi.restoreAllMocks());

describe("dev warnings for dropped group, pivot, and filter input", () => {
  it.each([
    ["an unknown column", ["regoin"], "regoin"],
    ["a column that is not groupable", ["note"], "note"],
    ["a repeated column", ["region", "region"], "region"],
    ["a fifth level", ["region", "city", "amount", "year", "tag"], "tag"],
  ])("warns when groupBy holds %s", (_, groupBy, needle) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    make({ groupBy });
    expect(warnings().some((m) => m.includes("groupBy") && m.includes("drops") && m.includes(needle))).toBe(true);
  });

  it("stays quiet for a valid groupBy", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    make({ groupBy: ["region", "city"] });
    expect(warnings().filter((m) => m.includes("drops"))).toEqual([]);
  });

  it("warns when the pivot names more than one column", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    make({ groupBy: ["region"], defaultPivot: { columnIds: ["city", "amount"] } });
    expect(warnings().some((m) => m.includes("pivot reads only the first column id"))).toBe(true);
  });

  it("warns when a pivot has no value column because every aggregate is a function", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    make({ groupBy: ["region"], defaultPivot: { columnIds: ["city"] } });
    expect(warnings().some((m) => m.includes("pivot has no values") && m.includes("amount"))).toBe(true);
  });

  it("warns when a filter group nests past the depth limit", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const leaf = { columnId: "city", operator: "equals", value: "Paris" };
    const deep = { join: "and", filters: [{ join: "and", filters: [{ join: "and", filters: [leaf] }] }] };
    make({ filterState: [deep] });
    expect(warnings().some((m) => m.includes("filter group") && m.includes("flatten"))).toBe(true);
  });
  it("reads a null-prototype id without throwing and warns once for each grid", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const odd = [Object.create(null) as string, "regoin"];
    expect(() => make({ groupBy: odd })).not.toThrow();
    make({ groupBy: ["other"] });
    make({ groupBy: odd });
    expect(warnings().filter((m) => m.includes("groupBy drops"))).toHaveLength(3);
  });
});
