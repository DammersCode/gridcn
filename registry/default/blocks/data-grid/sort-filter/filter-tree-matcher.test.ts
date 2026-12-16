import { describe, expect, it } from "vitest";
import { createFilterTreeMatcher } from "../data-grid";
import type { FilterNode } from "../types";

type Row = { city: string; rank: string };
const rows: Row[] = [
  { city: "Berlin", rank: "1" },
  { city: "Tokyo", rank: "5" },
  { city: "Paris", rank: "9" },
];
const read = (row: Row, columnId: string) => row[columnId as keyof Row];
const pass = (filters: FilterNode[]) => rows.filter(createFilterTreeMatcher(filters, { getText: read })).map((r) => r.city);

describe("createFilterTreeMatcher", () => {
  it("combines the roots with and", () => {
    expect(pass([{ columnId: "city", operator: "contains", value: "r" }, { columnId: "rank", operator: "gt", value: "2" }])).toEqual(["Paris"]);
  });

  it("joins a group with or and negates it with not", () => {
    const either: FilterNode = { join: "or", filters: [{ columnId: "city", operator: "equals", value: "Berlin" }, { columnId: "city", operator: "equals", value: "Tokyo" }] };
    expect(pass([either])).toEqual(["Berlin", "Tokyo"]);
    expect(pass([{ ...either, not: true }])).toEqual(["Paris"]);
  });

  it("matches every row for no filters and an empty group", () => {
    expect(pass([])).toHaveLength(3);
    expect(pass([{ join: "or", filters: [] }])).toHaveLength(3);
  });

  it("evaluates a top-level or only through a wrapping group", () => {
    const [berlin, tokyo]: FilterNode[] = [{ columnId: "city", operator: "equals", value: "Berlin" }, { columnId: "city", operator: "equals", value: "Tokyo" }];
    expect(pass([{ join: "or", filters: [berlin!, tokyo!] }])).toEqual(["Berlin", "Tokyo"]);
    expect(pass([berlin!, tokyo!])).toEqual([]);
  });

  it("reads a custom operator and a compare from optionsOf", () => {
    const filters: FilterNode[] = [{ columnId: "city", operator: "short", requiresValue: false }];
    const matcher = createFilterTreeMatcher(filters, { getText: read, optionsOf: () => ({ custom: (text) => text.length <= 5 }) });
    expect(rows.filter(matcher).map((r) => r.city)).toEqual(["Tokyo", "Paris"]);
  });

  it("ignores a filter with a blank operand at the root, in an or group, and in a not group", () => {
    const berlin: FilterNode = { columnId: "city", operator: "equals", value: "Berlin" };
    expect(pass([{ columnId: "city", operator: "notContains", value: "" }])).toHaveLength(3);
    expect(pass([{ join: "or", filters: [berlin, { columnId: "rank", operator: "lt", value: "" }] }])).toEqual(["Berlin"]);
    expect(pass([{ join: "and", not: true, filters: [{ columnId: "rank", operator: "gt", value: "" }] }])).toHaveLength(3);
    expect(pass([{ join: "and", not: true, filters: [berlin, { columnId: "city", operator: "isAnyOf", value: [] }] }])).toEqual(["Tokyo", "Paris"]);
    expect(pass([{ join: "or", filters: [berlin, { join: "and", filters: [{ columnId: "rank", operator: "gt", value: "" }] }] }])).toEqual(["Berlin"]);
  });

  it("reads a filters value that is not an array as no filters", () => {
    expect(rows.filter(createFilterTreeMatcher(null as never, { getText: read })).length).toBe(rows.length);
  });
});

describe("a text value of only marks U+0300 to U+036F under ignoreDiacritics", () => {
  const accentOnly: FilterNode = { columnId: "city", operator: "contains", value: "\u0301" };
  const tokyo: FilterNode = { columnId: "city", operator: "equals", value: "Tokyo" };
  const passFolded = (filters: FilterNode[]) => rows.filter(createFilterTreeMatcher(filters, { getText: read, optionsOf: () => ({ ignoreDiacritics: true }) })).map((r) => r.city);

  it("does not widen an or group", () => {
    expect(passFolded([{ join: "or", filters: [accentOnly, tokyo] }])).toEqual(["Tokyo"]);
  });

  it("does not empty a not group", () => {
    expect(passFolded([{ join: "and", not: true, filters: [accentOnly] }])).toEqual(["Berlin", "Tokyo", "Paris"]);
  });
});
