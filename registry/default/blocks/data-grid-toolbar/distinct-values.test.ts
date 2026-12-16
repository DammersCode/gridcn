import { describe, expect, it, vi } from "vitest";
import { cellTypes, type AnyColumnDef, type FilterNode, type FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { DISTINCT_VALUES_CAP, distinctColumnValues, isOwnSetFilter, narrowingFilters, type DistinctValuesInput } from "./distinct-values";

type Row = { city?: unknown; age?: unknown; status?: unknown; day?: unknown };

const columns: AnyColumnDef[] = [
  { id: "city", accessorKey: "city", header: "City" },
  { id: "age", accessorKey: "age", header: "Age", type: "number" },
  { id: "status", accessorKey: "status", header: "Status", type: "select", options: { choices: [{ value: "a", label: "Active" }, { value: "i", label: "Inactive" }] } },
  { id: "day", accessorKey: "day", header: "Day", type: "date", options: { displayFormat: { year: "numeric", month: "long", day: "numeric" }, locale: "en-US" } },
] as AnyColumnDef[];

function input(data: readonly unknown[], filterState: FilterNode[] = []): DistinctValuesInput {
  return { data, columns, cellTypes: cellTypes as DistinctValuesInput["cellTypes"], filterState };
}

const summary = (r: ReturnType<typeof distinctColumnValues>) => r.values.map((v) => [v.key, v.label, v.count]);

describe("distinctColumnValues with a throwing app function", () => {
  it("counts a row whose setValues throws as a blank and reports once", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("boom");
    const setValues = (value: unknown) => {
      if (value === "x") throw boom;
      return [{ value: String(value), label: String(value) }];
    };
    const own = [{ id: "city", accessorKey: "city", header: "City", filter: { setValues } }] as unknown as AnyColumnDef[];
    const result = distinctColumnValues({ data: [{ city: "x" }, { city: "a" }, { city: "x" }], columns: own, cellTypes: cellTypes as DistinctValuesInput["cellTypes"], filterState: [] }, "city");
    expect(result.values.map((v) => [v.key, v.count])).toEqual([["", 2], ["a", 1]]);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
    vi.unstubAllGlobals();
  });
});

describe("distinctColumnValues", () => {
  it("merges values that differ only by case and sums the counts", () => {
    const data: Row[] = [{ city: "Berlin" }, { city: "berlin" }, { city: "Bonn" }, { city: "BERLIN" }];
    const result = distinctColumnValues(input(data), "city");
    expect(summary(result)).toEqual([["berlin", "Berlin", 3], ["bonn", "Bonn", 1]]);
    expect(result.capped).toBe(false);
  });

  it("keeps values that differ only by case apart when the column filter sets matchCase", () => {
    const data: Row[] = [{ city: "Berlin" }, { city: "berlin" }, { city: "Berlin" }];
    const caseColumns = columns.map((c) => (c.id === "city" ? { ...c, filter: { matchCase: true } } : c));
    const result = distinctColumnValues({ ...input(data), columns: caseColumns }, "city");
    expect(summary(result)).toEqual([["Berlin", "Berlin", 2], ["berlin", "berlin", 1]]);
  });

  it("orders the values by sortLocale", () => {
    const data: Row[] = [{ city: "ä" }, { city: "z" }];
    expect(distinctColumnValues(input(data), "city").values.map((v) => v.text)).toEqual(["ä", "z"]);
    expect(distinctColumnValues({ ...input(data), sortLocale: "sv" }, "city").values.map((v) => v.text)).toEqual(["z", "ä"]);
  });

  it("a text range filter keeps the rows the sort locale keeps", () => {
    const data = [{ city: "ä", age: 1 }, { city: "a", age: 2 }];
    const filters: FilterSpec[] = [{ columnId: "city", operator: "gt", value: "z" }];
    const ages = (sortLocale?: string) => distinctColumnValues({ ...input(data, filters), sortLocale }, "age").values.map((v) => v.key);
    expect(ages("sv")).toEqual(["1"]);
    expect(ages()).toEqual([]);
  });

  it("keeps the first-seen original text of each key", () => {
    const data: Row[] = [{ city: "berlin" }, { city: "Berlin" }, { city: "BONN" }];
    expect(distinctColumnValues(input(data), "city").values.map((v) => [v.key, v.text])).toEqual([["berlin", "berlin"], ["bonn", "BONN"]]);
  });

  it("counts null, undefined and empty text as one blank entry with an empty key", () => {
    const data: Row[] = [{ city: null }, { city: undefined }, { city: "" }, {}, { city: "Bonn" }];
    const result = distinctColumnValues(input(data), "city");
    expect(summary(result)).toEqual([["", "", 4], ["bonn", "Bonn", 1]]);
  });

  it("applies the other filters and ignores the column's own set filter", () => {
    const data: Row[] = [
      { city: "Berlin", age: 10 },
      { city: "Bonn", age: 20 },
      { city: "Koeln", age: 30 },
    ];
    const filters: FilterSpec[] = [
      { columnId: "age", operator: "gte", value: "20" },
      { columnId: "city", operator: "isAnyOf", value: ["berlin"] },
    ];
    expect(summary(distinctColumnValues(input(data, filters), "city")).map((r) => r[0])).toEqual(["bonn", "koeln"]);
    const none: FilterSpec[] = [{ columnId: "city", operator: "isNoneOf", value: ["bonn"] }];
    expect(distinctColumnValues(input(data, none), "city").values).toHaveLength(3);
  });

  it("keeps a condition filter on the same column active", () => {
    const data: Row[] = [{ city: "Berlin" }, { city: "Bonn" }, { city: "Koeln" }];
    const filters: FilterSpec[] = [
      { columnId: "city", operator: "startsWith", value: "b" },
      { columnId: "city", operator: "isAnyOf", value: ["koeln"] },
    ];
    expect(distinctColumnValues(input(data, filters), "city").values.map((v) => v.key)).toEqual(["berlin", "bonn"]);
  });

  it("counts only rows that pass an or group, with no or-bypass", () => {
    const data: Row[] = [{ city: "Berlin", age: 10 }, { city: "Bonn", age: 99 }, { city: "Koeln", age: 5 }];
    const group: FilterNode = { join: "or", filters: [{ columnId: "age", operator: "gt", value: "50" }, { columnId: "city", operator: "equals", value: "Koeln" }] };
    expect(distinctColumnValues(input(data, [group]), "city").values.map((v) => v.key)).toEqual(["bonn", "koeln"]);
  });

  it("counts a set row of the column inside a group as an other filter", () => {
    const data: Row[] = [{ city: "Berlin" }, { city: "Bonn" }, { city: "Koeln" }];
    const group: FilterNode = { join: "or", filters: [{ columnId: "city", operator: "isAnyOf", value: ["koeln"] }, { columnId: "city", operator: "isAnyOf", value: ["bonn"] }] };
    expect(distinctColumnValues(input(data, [group]), "city").values.map((v) => v.key)).toEqual(["bonn", "koeln"]);
  });

  it("stops adding keys at the cap and reports it", () => {
    const data: Row[] = Array.from({ length: DISTINCT_VALUES_CAP + 5 }, (_, i) => ({ city: `c${i}` }));
    data.push({ city: "c0" });
    const result = distinctColumnValues(input(data), "city");
    expect(result.capped).toBe(true);
    expect(result.values).toHaveLength(DISTINCT_VALUES_CAP);
    expect(result.values.find((v) => v.key === "c0")?.count).toBe(2);
  });

  it("reports holes only when the data has unloaded rows", () => {
    expect(distinctColumnValues(input([{ city: "Bonn" }, undefined]), "city").hasHoles).toBe(true);
    expect(distinctColumnValues(input([{ city: "Bonn" }]), "city").hasHoles).toBe(false);
  });

  it("skips lazy holes instead of counting them as blanks", () => {
    const data: unknown[] = [{ city: "Bonn" }, undefined, { city: "" }];
    expect(summary(distinctColumnValues(input(data), "city"))).toEqual([["", "", 1], ["bonn", "Bonn", 1]]);
  });

  it("labels select values with the choice label and keeps the stored value as key", () => {
    const data: Row[] = [{ status: "i" }, { status: "a" }, { status: "a" }];
    expect(summary(distinctColumnValues(input(data), "status"))).toEqual([["a", "Active", 2], ["i", "Inactive", 1]]);
  });

  it("labels date values with the display format", () => {
    const data: Row[] = [{ day: "2026-03-02" }, { day: "2026-01-15" }];
    expect(summary(distinctColumnValues(input(data), "day"))).toEqual([
      ["2026-01-15", "January 15, 2026", 1],
      ["2026-03-02", "March 2, 2026", 1],
    ]);
  });

  it("sorts numbers numerically through the cell type", () => {
    const data: Row[] = [{ age: 10 }, { age: 9 }, { age: 100 }];
    expect(distinctColumnValues(input(data), "age").values.map((v) => v.key)).toEqual(["9", "10", "100"]);
  });

  it("survives null-prototype and throwing values", () => {
    const hostile = Object.create(null) as Record<string, unknown>;
    const throwing = { toString() { throw new Error("boom"); } };
    const data: Row[] = [{ city: hostile }, { city: throwing }, { city: "Bonn" }];
    const result = distinctColumnValues(input(data), "city");
    expect(summary(result)).toEqual([["", "", 2], ["bonn", "Bonn", 1]]);
  });
});

describe("distinctColumnValues under filterMode server", () => {
  it("ignores the filters: the server already applied them", () => {
    const state = {
      data: [{ city: "A" }, { city: "B" }],
      columns: [{ id: "city", header: "City", accessorKey: "city" }],
      cellTypes: {},
      filterState: [{ columnId: "city", operator: "equals", value: "A" }],
      filterMode: "server",
    } as unknown as Parameters<typeof distinctColumnValues>[0];
    expect(distinctColumnValues(state, "city").values.map((v) => v.text)).toEqual(["A", "B"]);
  });
});

describe("isOwnSetFilter", () => {
  it("counts a custom operator holding a list as the column's own set row", () => {
    const custom = new Map([
      ["tagged", { id: "tagged", label: "tagged", input: "list" as const }],
      ["span", { id: "span", label: "spans", input: "range" as const }],
    ]);
    expect(isOwnSetFilter({ columnId: "c", operator: "tagged", value: ["a"] }, "c", custom)).toBe(true);
    expect(isOwnSetFilter({ columnId: "c", operator: "span", value: ["1", "2"] }, "c", custom)).toBe(false);
    expect(isOwnSetFilter({ columnId: "c", operator: "isBetween", value: ["1", "2"] }, "c")).toBe(false);
    expect(isOwnSetFilter({ columnId: "c", operator: "isAnyOf", value: ["a"] }, "c")).toBe(true);
  });
});

describe("distinctColumnValues with a custom list row", () => {
  const tagged = { id: "tagged", label: "tagged", input: "list" as const, match: (text: string, filter: FilterSpec) => Array.isArray(filter.value) && filter.value.includes(text) };
  const cols = [{ id: "city", accessorKey: "city", header: "City", filter: { operators: [tagged] } }] as AnyColumnDef[];
  const data: Row[] = [{ city: "a" }, { city: "b" }];
  const state = { ...input(data, [{ columnId: "city", operator: "tagged", value: ["a"] }]), columns: cols };

  it("keeps the row out of the value list by default", () => {
    expect(distinctColumnValues(state, "city").values.map((v) => v.key)).toEqual(["a", "b"]);
  });

  it("applies the row when the caller does not write it", () => {
    expect(distinctColumnValues(state, "city", false).values.map((v) => v.key)).toEqual(["a"]);
  });
});

describe("distinctColumnValues with filter.setValues", () => {
  const LABELS: Record<string, string> = { a: "Alpha", b: "Beta", c: "Gamma" };
  const RANK: Record<string, number> = { c: 0, b: 1, a: 2 };
  const tags = (filter: object) => ({
    ...cellTypes.text,
    toText: (value: unknown) => (Array.isArray(value) ? value.join(", ") : ""),
    filter: { setValues: (value: unknown) => (value as string[]).map((tag) => ({ value: tag, label: LABELS[tag.toLowerCase()] })), ...filter },
  });
  const tagInput = (data: readonly unknown[], filter: object = {}, column: Partial<AnyColumnDef> = {}): DistinctValuesInput => ({
    ...input(data),
    columns: [{ id: "tags", accessorKey: "tags", header: "Tags", type: "tags", ...column }] as AnyColumnDef[],
    cellTypes: { ...cellTypes, tags: tags(filter) } as DistinctValuesInput["cellTypes"],
  });

  it("labels a value whose toText throws with its raw text, and reports the first throw", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("boom");
    const throwing = { ...cellTypes.text, toText: () => { throw boom; } };
    const columns = [{ id: "city", accessorKey: "city", header: "City", type: "text" }] as AnyColumnDef[];
    const values = distinctColumnValues({ ...input([{ city: "Bonn" }, { city: "Rome" }]), columns, cellTypes: { ...cellTypes, text: throwing } as DistinctValuesInput["cellTypes"] }, "city");
    expect(summary(values)).toEqual([["bonn", "Bonn", 1], ["rome", "Rome", 1]]);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
    vi.unstubAllGlobals();
  });

  it("counts each entry once per row, lowercases keys, and counts an empty list as a blank", () => {
    const data = [{ tags: ["b", "a"] }, { tags: ["a", "a"] }, { tags: [] }, { tags: ["C"] }, { tags: ["c"] }];
    expect(summary(distinctColumnValues(tagInput(data), "tags"))).toEqual([["", "", 1], ["a", "Alpha", 2], ["b", "Beta", 1], ["c", "Gamma", 2]]);
  });

  it("sorts the entries by filter.compare over their value", () => {
    const compare = (a: string, b: string) => RANK[a.toLowerCase()]! - RANK[b.toLowerCase()]!;
    const data = [{ tags: ["a", "b"] }, { tags: ["c"] }];
    expect(distinctColumnValues(tagInput(data, { compare }), "tags").values.map((v) => v.text)).toEqual(["c", "b", "a"]);
  });

  it("counts a row whose setValues throws as one blank", () => {
    const setValues = (value: unknown) => {
      if (value === null) throw new Error("boom");
      return (value as string[]).map((tag) => ({ value: tag }));
    };
    expect(summary(distinctColumnValues(tagInput([{ tags: null }, { tags: ["a"] }], { setValues }), "tags"))).toEqual([["", "", 1], ["a", "a", 1]]);
  });

  it("reads a null entry as a blank instead of throwing", () => {
    const setValues = () => [null, { value: "a" }] as never;
    expect(summary(distinctColumnValues(tagInput([{ tags: ["a"] }], { setValues }), "tags"))).toEqual([["", "", 1], ["a", "a", 1]]);
  });

  it("prefers the column's setValues over the cell type's", () => {
    const column = { filter: { setValues: () => [{ value: "own", label: "Own" }] } };
    expect(summary(distinctColumnValues(tagInput([{ tags: ["a"] }], {}, column), "tags"))).toEqual([["own", "Own", 1]]);
  });

  it("stops adding entry keys at the cap and keeps counting known ones", () => {
    const many = Array.from({ length: DISTINCT_VALUES_CAP + 5 }, (_, i) => `t${i}`);
    const result = distinctColumnValues(tagInput([{ tags: many }, { tags: ["t0"] }]), "tags");
    expect(result.capped).toBe(true);
    expect(result.values).toHaveLength(DISTINCT_VALUES_CAP);
    expect(result.values.find((v) => v.key === "t0")?.count).toBe(2);
  });
});

describe("distinctColumnValues under a root or join", () => {
  const data: Row[] = [{ city: "Berlin", age: 10 }, { city: "Bonn", age: 99 }, { city: "Koeln", age: 5 }];
  const ageEntry: FilterNode = { columnId: "age", operator: "gt", value: "50" };

  it("lists every value, because an or entry can only add rows", () => {
    const keys = (join: "and" | "or") => distinctColumnValues({ ...input(data, [ageEntry]), filterJoin: join }, "city").values.map((v) => v.key);
    expect(keys("and")).toEqual(["bonn"]);
    expect(keys("or")).toEqual(["berlin", "bonn", "koeln"]);
  });
});

describe("narrowingFilters", () => {
  it("leaves out a blank filter row, so fetchFilterValues never gets one", () => {
    const kept: FilterSpec = { columnId: "city", operator: "contains", value: "a" };
    expect(narrowingFilters({ filterState: [kept, { columnId: "age", operator: "gt", value: "" }] }, "name")).toEqual([kept]);
  });
});
