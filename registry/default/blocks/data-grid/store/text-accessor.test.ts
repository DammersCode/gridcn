import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { buildViewIndex, makeFilterPredicate } from "../sort-filter";
import type { CellType, FilterNode } from "../types";
import { textAccessorFor } from "./text-accessor";

const boom = new Error("bad accessor");
const rows = [{ n: 1 }, { n: 2 }, { n: 3 }];
// a new function per call: a function reports its first throw once per module
const throwingColumn = (type?: string) => ({ id: "calc", header: "Calc", type, accessorFn: (row: { n: number }) => {
  if (row.n === 2) throw boom;
  return row.n === 1 ? "" : `v${row.n}`;
} });
const accessorOf = (type?: string) => textAccessorFor([throwingColumn(type)] as never, rows, cellTypes as Record<string, CellType>);

let reportError: ReturnType<typeof vi.fn>;
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
});
afterEach(() => vi.unstubAllGlobals());

describe("an accessorFn that throws in the view", () => {
  it.each<[string, FilterNode]>([
    ["empty", { columnId: "calc", operator: "empty" }],
    ["notContains", { columnId: "calc", operator: "notContains", value: "x" }],
    ["notEquals", { columnId: "calc", operator: "notEquals", value: "x" }],
    ["isNoneOf", { columnId: "calc", operator: "isNoneOf", value: ["x"] }],
    ["a not group", { join: "and", not: true, filters: [{ columnId: "calc", operator: "equals", value: "x" }] }],
    ["an or group", { join: "or", filters: [{ columnId: "calc", operator: "equals", value: "x" }, { columnId: "calc", operator: "notEquals", value: "x" }] }],
  ])("fails the row under %s, on the rebuild and the incremental path", (_name, filter) => {
    const accessor = accessorOf();
    expect(buildViewIndex(rows.length, accessor, { sorts: [], filters: [filter] })).not.toContain(1);
    expect(makeFilterPredicate(accessorOf(), [filter])(1)).toBe(false);
  });

  it("keeps the other rows of a filter", () => {
    expect(buildViewIndex(rows.length, accessorOf(), { sorts: [], filters: [{ columnId: "calc", operator: "notEquals", value: "x" }] })).toEqual([0, 2]);
  });

  it.each([undefined, "text", "number"])("sorts the row as empty for type %s, and reports once", async (type) => {
    const accessor = accessorOf(type);
    expect(buildViewIndex(rows.length, accessor, { sorts: [{ columnId: "calc", direction: "desc" }], filters: [] })).toContain(1);
    expect(buildViewIndex(300, textAccessorFor([throwingColumn(type)] as never, Array.from({ length: 300 }, (_, i) => rows[i % 3]!), cellTypes as Record<string, CellType>), { sorts: [{ columnId: "calc", direction: "asc" }], filters: [] })).toHaveLength(300);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom], [boom]]);
  });

  it("finds no search hit in the row", () => {
    expect(buildViewIndex(rows.length, accessorOf(), { sorts: [], filters: [], search: "v", searchColumnIds: ["calc"] })).toEqual([2]);
  });
});
