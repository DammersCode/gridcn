import { describe, expect, it } from "vitest";
import type { SearchOptions } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string; price: unknown };

/** Above the rows that a find reads cell by cell, and above the distinct values a column dictionary holds. */
const COUNT = 9_000;
const ODD: Record<number, unknown> = { 10: Number.NaN, 5_000: Infinity, 5_001: -Infinity, 6_000: 1e21, 6_001: 1.5e-7, 7_000: "12 meyer", 8_999: Number.NaN };
const rows: Row[] = Array.from({ length: COUNT }, (_, i) => ({ id: `r${i}`, name: i === 8_500 ? "Meyer 7" : `#${i}`, price: ODD[i] ?? i + 0.25 }));

function hitsOf(searchMode: "filter" | "highlight", text: string, priceType: Record<string, unknown>, options?: SearchOptions) {
  const columns = [{ id: "name", header: "Name", accessorKey: "name", type: "text" }, { id: "price", header: "Price", accessorKey: "price", ...priceType }];
  const base = createDataGridStore({ data: [], columns: [], getRowId: (row: Row) => row.id } as unknown as InternalSyncProps).getState().cellTypes["number"];
  const cellTypes = { money: { ...base, toSearchText: (value: unknown) => `${String(value)} eur` } };
  const store = createDataGridStore({ defaultData: rows, columns, cellTypes, getRowId: (row: Row) => row.id, searchMode } as unknown as InternalSyncProps); // the test rows are erased at the store boundary
  store.getState().actions.setSearchText(text, options);
  const s = store.getState();
  return { hits: s.searchMatches.map((match) => `${match.rowId}:${match.columnId}`), viewRows: s.viewIndex.length, capped: s.searchMatchesCapped };
}

describe.each(["filter", "highlight"] as const)("a search of number cells with searchMode=%s", (mode) => {
  it.each([
    ["meyer", ["r7000:price", "r8500:name"]],
    ["nan", ["r10:price", "r8999:price"]],
    ["INF", ["r5000:price", "r5001:price"]],
    ["-inf", ["r5001:price"]],
    ["1e+21", ["r6000:price"]],
    ["5e-7", ["r6001:price"]],
    ["8998.25", ["r8998:price"]],
    ["qqq", []],
  ])("finds %s", (text, expected) => {
    for (const priceType of [{ type: "number" }, {}]) expect(hitsOf(mode, text, priceType).hits).toEqual(expected);
  });

  it("reads the text of a custom type that writes letters after its numbers", () => {
    expect(hitsOf(mode, "8998.25 eur", { type: "money" }, { byWord: false }).hits).toEqual(["r8998:price"]);
    expect(hitsOf(mode, "eur", { type: "money" }).capped).toBe(true);
  });

  it("stops a common word at the first hits in view order", () => {
    const { hits, capped, viewRows } = hitsOf(mode, "#", { type: "number" });
    expect([capped, hits.length, hits[0], hits.at(-1)]).toEqual([true, 1000, "r0:name", "r999:name"]);
    expect(viewRows).toBe(mode === "filter" ? COUNT - 1 : COUNT);
  });
});
