import { describe, expect, it, vi } from "vitest";
import {
  buildViewIndex,
  createFilterMatcher,
  defaultCompareText,
  findSearchMatches,
  makeFilterPredicate,
  makeFilterTest,
  pruneFilterSpecs,
  matchesFilter,
  type CellAccessor,
} from ".";
import { textAccessorFor } from "../store/text-accessor";
import type { FilterGroup, FilterNode, FilterSpec, SortSpec } from "../types";

/** Builds a CellAccessor over a row-major table of column-id -> text. */
function tableAccessor(rows: Record<string, string>[]): CellAccessor {
  return {
    getText: (rowIndex, columnId) => rows[rowIndex]?.[columnId] ?? "",
  };
}

describe("defaultCompareText", () => {
  it("compares numerically within strings", () => {
    expect(defaultCompareText("2", "10")).toBeLessThan(0);
    expect(defaultCompareText("10", "2")).toBeGreaterThan(0);
  });

  it("is case-insensitive", () => {
    expect(defaultCompareText("a", "A")).toBe(0);
  });

  it("sorts empty strings last regardless of comparand order", () => {
    expect(defaultCompareText("", "a")).toBeGreaterThan(0);
    expect(defaultCompareText("a", "")).toBeLessThan(0);
    expect(defaultCompareText("", "")).toBe(0);
  });
});

describe("matchesFilter", () => {
  const cases: [string, FilterSpec, boolean][] = [
    ["hello world", { columnId: "c", operator: "contains", value: "world" }, true],
    ["hello world", { columnId: "c", operator: "contains", value: "xyz" }, false],
    ["hello world", { columnId: "c", operator: "notContains", value: "xyz" }, true],
    ["hello world", { columnId: "c", operator: "notContains", value: "world" }, false],
    ["Hello", { columnId: "c", operator: "equals", value: "hello" }, true],
    ["Hello", { columnId: "c", operator: "equals", value: "goodbye" }, false],
    ["Hello", { columnId: "c", operator: "notEquals", value: "goodbye" }, true],
    ["Hello", { columnId: "c", operator: "notEquals", value: "hello" }, false],
    ["hello world", { columnId: "c", operator: "startsWith", value: "hello" }, true],
    ["hello world", { columnId: "c", operator: "startsWith", value: "world" }, false],
    ["hello world", { columnId: "c", operator: "endsWith", value: "world" }, true],
    ["hello world", { columnId: "c", operator: "endsWith", value: "hello" }, false],
    ["", { columnId: "c", operator: "empty" }, true],
    ["x", { columnId: "c", operator: "empty" }, false],
    ["x", { columnId: "c", operator: "notEmpty" }, true],
    ["", { columnId: "c", operator: "notEmpty" }, false],
  ];

  for (const [text, filter, expected] of cases) {
    it(`${filter.operator} on "${text}" with value "${filter.value ?? ""}" -> ${expected}`, () => {
      expect(matchesFilter(text, filter)).toBe(expected);
    });
  }

  it("empty/notEmpty ignore filter.value", () => {
    expect(matchesFilter("", { columnId: "c", operator: "empty", value: "ignored" })).toBe(true);
    expect(matchesFilter("x", { columnId: "c", operator: "notEmpty", value: "ignored" })).toBe(true);
  });

  describe("numeric comparisons", () => {
    it("compares numerically when both sides parse as numbers", () => {
      expect(matchesFilter("10", { columnId: "c", operator: "gt", value: "2" })).toBe(true);
      expect(matchesFilter("2", { columnId: "c", operator: "gt", value: "10" })).toBe(false);
      expect(matchesFilter("10", { columnId: "c", operator: "gte", value: "10" })).toBe(true);
      expect(matchesFilter("9", { columnId: "c", operator: "lt", value: "10" })).toBe(true);
      expect(matchesFilter("10", { columnId: "c", operator: "lte", value: "10" })).toBe(true);
      expect(matchesFilter("11", { columnId: "c", operator: "lte", value: "10" })).toBe(false);
    });

    it("falls back to localeCompare when either side is non-numeric", () => {
      // "b" > "a" lexically, so gt is true even though neither parses as a number.
      expect(matchesFilter("b", { columnId: "c", operator: "gt", value: "a" })).toBe(true);
      expect(matchesFilter("apple", { columnId: "c", operator: "lt", value: "10" })).toBe(
        "apple".localeCompare("10") < 0,
      );
    });

    it("text fallback is case-insensitive, matching the other operators", () => {
      expect(matchesFilter("Banana", { columnId: "c", operator: "gt", value: "apple" })).toBe(true);
      expect(matchesFilter("apple", { columnId: "c", operator: "gte", value: "APPLE" })).toBe(true);
    });

    it("falls back to text comparison when the filter value is blank (fails to parse as a number)", () => {
      // text "5" parses numerically but a blank/whitespace filter value does not, so this
      // must take the defaultCompareText path rather than throwing or coercing "" to 0.
      expect(matchesFilter("5", { columnId: "c", operator: "gt", value: "  " })).toBe(
        "5".localeCompare("  ") > 0,
      );
    });

    it("blank cell text never satisfies gt/gte/lt/lte", () => {
      expect(matchesFilter("", { columnId: "c", operator: "gt", value: "100" })).toBe(false);
      expect(matchesFilter("", { columnId: "c", operator: "gte", value: "100" })).toBe(false);
      expect(matchesFilter("", { columnId: "c", operator: "lt", value: "100" })).toBe(false);
      expect(matchesFilter("", { columnId: "c", operator: "lte", value: "100" })).toBe(false);
    });
  });

  describe("isAnyOf", () => {
    const anyOf = (value: string[]) => ({ columnId: "c", operator: "isAnyOf" as const, value });

    it("matches when the text equals any listed choice", () => {
      const filter = anyOf(["active", "pending"]);
      expect(matchesFilter("active", filter)).toBe(true);
      expect(matchesFilter("pending", filter)).toBe(true);
      expect(matchesFilter("archived", filter)).toBe(false);
    });

    it("compares case-insensitively, like equals", () => {
      expect(matchesFilter("ACTIVE", anyOf(["active"]))).toBe(true);
      expect(matchesFilter("active", anyOf(["ACTIVE"]))).toBe(true);
    });

    it("matches an empty cell only when the empty string is a listed choice", () => {
      expect(matchesFilter("", anyOf(["active"]))).toBe(false);
      expect(matchesFilter("", anyOf([""]))).toBe(true);
    });

    it("requires an exact match, not a substring", () => {
      expect(matchesFilter("act", anyOf(["active"]))).toBe(false);
      expect(matchesFilter("active x", anyOf(["active"]))).toBe(false);
    });

    // the two matchers are kept in sync by hand, so every case above is re-run through the prepared one
    it("createFilterMatcher agrees with matchesFilter on every case", () => {
      const cases: { text: string; value: string[] }[] = [
        { text: "active", value: ["active", "pending"] },
        { text: "archived", value: ["active", "pending"] },
        { text: "ACTIVE", value: ["active"] },
        { text: "active", value: [] },
        { text: "", value: [] },
        { text: "", value: [""] },
        { text: "act", value: ["active"] },
      ];
      for (const { text, value } of cases) {
        const filter = anyOf(value);
        expect(createFilterMatcher(filter)(text), `text=${JSON.stringify(text)} value=${JSON.stringify(value)}`).toBe(
          matchesFilter(text, filter),
        );
      }
    });
  });

  describe("isNoneOf", () => {
    const noneOf = (value: string[]) => ({ columnId: "c", operator: "isNoneOf" as const, value });

    it("matches when the text equals none of the listed choices", () => {
      const filter = noneOf(["active", "pending"]);
      expect(matchesFilter("archived", filter)).toBe(true);
      expect(matchesFilter("active", filter)).toBe(false);
      expect(matchesFilter("pending", filter)).toBe(false);
    });

    it("compares case-insensitively, like equals", () => {
      expect(matchesFilter("ACTIVE", noneOf(["active"]))).toBe(false);
      expect(matchesFilter("active", noneOf(["ACTIVE"]))).toBe(false);
    });

    it("ignores list entries that are not strings", () => {
      const mixed = { columnId: "c", operator: "isNoneOf" as const, value: [1, "active"] as unknown as string[] };
      const anyOf = { ...mixed, operator: "isAnyOf" as const };
      for (const test of [(text: string, f: FilterSpec) => matchesFilter(text, f), (text: string, f: FilterSpec) => createFilterMatcher(f)(text)]) {
        expect(test("active", mixed)).toBe(false);
        expect(test("other", mixed)).toBe(true);
        expect(test("active", anyOf)).toBe(true);
        expect(test("other", anyOf)).toBe(false);
      }
    });

    it("matches every row when the choice list is empty", () => {
      expect(matchesFilter("active", noneOf([]))).toBe(true);
      expect(matchesFilter("", noneOf([]))).toBe(true);
    });

    it("excludes an empty cell only when the empty string is a listed choice", () => {
      expect(matchesFilter("", noneOf(["active"]))).toBe(true);
      expect(matchesFilter("", noneOf([""]))).toBe(false);
    });

    it("requires an exact match, not a substring", () => {
      expect(matchesFilter("act", noneOf(["active"]))).toBe(true);
    });
  });

  describe("isBetween", () => {
    it("matches inclusive numeric range, both bounds", () => {
      expect(matchesFilter("10", { columnId: "c", operator: "isBetween", value: ["5", "15"] })).toBe(true);
      expect(matchesFilter("5", { columnId: "c", operator: "isBetween", value: ["5", "15"] })).toBe(true);
      expect(matchesFilter("15", { columnId: "c", operator: "isBetween", value: ["5", "15"] })).toBe(true);
      expect(matchesFilter("4", { columnId: "c", operator: "isBetween", value: ["5", "15"] })).toBe(false);
      expect(matchesFilter("16", { columnId: "c", operator: "isBetween", value: ["5", "15"] })).toBe(false);
    });

    it("matches inclusive date range (ISO strings sort lexically = chronologically)", () => {
      const filter = { columnId: "c", operator: "isBetween" as const, value: ["2024-01-01", "2024-06-30"] as [string, string] };
      expect(matchesFilter("2024-03-15", filter)).toBe(true);
      expect(matchesFilter("2024-01-01", filter)).toBe(true);
      expect(matchesFilter("2024-06-30", filter)).toBe(true);
      expect(matchesFilter("2023-12-31", filter)).toBe(false);
      expect(matchesFilter("2024-07-01", filter)).toBe(false);
    });

    it("an empty min bound leaves the lower side open (<=  max only)", () => {
      const filter = { columnId: "c", operator: "isBetween" as const, value: ["", "10"] as [string, string] };
      expect(matchesFilter("-100", filter)).toBe(true);
      expect(matchesFilter("10", filter)).toBe(true);
      expect(matchesFilter("11", filter)).toBe(false);
    });

    it("an empty max bound leaves the upper side open (>= min only)", () => {
      const filter = { columnId: "c", operator: "isBetween" as const, value: ["10", ""] as [string, string] };
      expect(matchesFilter("100", filter)).toBe(true);
      expect(matchesFilter("10", filter)).toBe(true);
      expect(matchesFilter("9", filter)).toBe(false);
    });

    it("blank cell text never satisfies isBetween", () => {
      expect(matchesFilter("", { columnId: "c", operator: "isBetween", value: ["1", "10"] })).toBe(false);
    });
  });
});

describe("a blank operand", () => {
  it.each([
    ["contains", ""],
    ["notContains", ""],
    ["equals", ""],
    ["notEquals", ""],
    ["startsWith", ""],
    ["endsWith", ""],
    ["gt", ""],
    ["gte", ""],
    ["lt", ""],
    ["lte", ""],
    ["equals", undefined],
    ["isBetween", ["", ""]],
    ["isBetween", undefined],
    ["isAnyOf", []],
    ["isNoneOf", []],
  ] as [FilterSpec["operator"], FilterSpec["value"]][])("%s %j matches every row", (operator, value) => {
    const filter: FilterSpec = { columnId: "c", operator, value };
    for (const text of ["", "x", "10"]) {
      expect(matchesFilter(text, filter)).toBe(true);
      expect(createFilterMatcher(filter)(text)).toBe(true);
    }
  });

  it("keeps the meaning of empty, notEmpty, a one-sided range, and a blank list entry", () => {
    expect(matchesFilter("x", { columnId: "c", operator: "empty" })).toBe(false);
    expect(matchesFilter("", { columnId: "c", operator: "notEmpty" })).toBe(false);
    expect(matchesFilter("", { columnId: "c", operator: "isBetween", value: ["", "10"] })).toBe(false);
    expect(matchesFilter("x", { columnId: "c", operator: "isAnyOf", value: [""] })).toBe(false);
  });
});

describe("createFilterMatcher", () => {
  // Parity check: the optimized per-row matcher (bounds parsed once) must agree with matchesFilter
  // (the reference, re-parses per call) on every case above — same texts, same filters, run through both.
  const texts = ["hello world", "Hello", "", "x", "10", "2", "9", "11", "b", "a", "apple", "5", "Banana", "APPLE", "  "];
  const filters: FilterSpec[] = [
    { columnId: "c", operator: "contains", value: "world" },
    { columnId: "c", operator: "notContains", value: "xyz" },
    { columnId: "c", operator: "equals", value: "hello" },
    { columnId: "c", operator: "notEquals", value: "goodbye" },
    { columnId: "c", operator: "startsWith", value: "hello" },
    { columnId: "c", operator: "endsWith", value: "world" },
    { columnId: "c", operator: "empty" },
    { columnId: "c", operator: "notEmpty" },
    { columnId: "c", operator: "gt", value: "2" },
    { columnId: "c", operator: "gte", value: "10" },
    { columnId: "c", operator: "lt", value: "10" },
    { columnId: "c", operator: "lte", value: "10" },
    { columnId: "c", operator: "gt", value: "a" },
    { columnId: "c", operator: "lt", value: "10" },
    { columnId: "c", operator: "gt", value: "apple" },
    { columnId: "c", operator: "gte", value: "APPLE" },
    { columnId: "c", operator: "gt", value: "  " },
    { columnId: "c", operator: "isAnyOf", value: ["hello", "x", "10"] },
    { columnId: "c", operator: "isNoneOf", value: ["hello", "x", "10"] },
    { columnId: "c", operator: "isNoneOf", value: [] },
    { columnId: "c", operator: "isNoneOf", value: [""] },
    { columnId: "c", operator: "isNoneOf" },
    { columnId: "c", operator: "isBetween", value: ["5", "15"] },
    { columnId: "c", operator: "isBetween", value: ["2024-01-01", "2024-06-30"] },
    { columnId: "c", operator: "isBetween", value: ["", "10"] },
    { columnId: "c", operator: "isBetween", value: ["10", ""] },
    { columnId: "c", operator: "isBetween", value: ["", ""] },
    { columnId: "c", operator: "isBetween" },
  ];

  it("agrees with matchesFilter for every (text, filter) pair", () => {
    for (const filter of filters) {
      const test = createFilterMatcher(filter);
      for (const text of texts) {
        expect(test(text), `operator=${filter.operator} value=${JSON.stringify(filter.value)} text=${JSON.stringify(text)}`).toBe(
          matchesFilter(text, filter),
        );
      }
    }
  });

  it("also agrees on ISO date range texts", () => {
    const filter: FilterSpec = { columnId: "c", operator: "isBetween", value: ["2024-01-01", "2024-06-30"] };
    const test = createFilterMatcher(filter);
    for (const text of ["2024-03-15", "2024-01-01", "2024-06-30", "2023-12-31", "2024-07-01"]) {
      expect(test(text)).toBe(matchesFilter(text, filter));
    }
  });
});

describe("buildViewIndex", () => {
  it("preserves original order when there are no sorts", () => {
    const rows = [{ a: "c" }, { a: "a" }, { a: "b" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts: [], filters: [] });
    expect(result).toEqual([0, 1, 2]);
  });

  it("sorts numeric-aware ascending", () => {
    const rows = [{ n: "10" }, { n: "2" }, { n: "1" }];
    const sorts: SortSpec[] = [{ columnId: "n", direction: "asc" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts, filters: [] });
    expect(result.map((i) => rows[i]!.n)).toEqual(["1", "2", "10"]);
  });

  it("sorts numeric-aware descending", () => {
    const rows = [{ n: "10" }, { n: "2" }, { n: "1" }];
    const sorts: SortSpec[] = [{ columnId: "n", direction: "desc" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts, filters: [] });
    expect(result.map((i) => rows[i]!.n)).toEqual(["10", "2", "1"]);
  });

  it("sorts[0] is primary, sorts[1] only breaks ties", () => {
    const rows = [
      { group: "b", n: "2" },
      { group: "a", n: "3" },
      { group: "a", n: "1" },
      { group: "b", n: "1" },
    ];
    const sorts: SortSpec[] = [
      { columnId: "group", direction: "asc" },
      { columnId: "n", direction: "asc" },
    ];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts, filters: [] });
    expect(result.map((i) => `${rows[i]!.group}${rows[i]!.n}`)).toEqual(["a1", "a3", "b1", "b2"]);
  });

  it("is stable: equal rows retain relative original order", () => {
    const rows = [
      { group: "a", tag: "first" },
      { group: "b", tag: "second" },
      { group: "a", tag: "third" },
    ];
    const sorts: SortSpec[] = [{ columnId: "group", direction: "asc" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts, filters: [] });
    expect(result.map((i) => rows[i]!.tag)).toEqual(["first", "third", "second"]);
  });

  it("sorts empty values last in both asc and desc", () => {
    const rows = [{ a: "b" }, { a: "" }, { a: "a" }];
    const asc = buildViewIndex(rows.length, tableAccessor(rows), {
      sorts: [{ columnId: "a", direction: "asc" }],
      filters: [],
    });
    expect(asc.map((i) => rows[i]!.a)).toEqual(["a", "b", ""]);

    const desc = buildViewIndex(rows.length, tableAccessor(rows), {
      sorts: [{ columnId: "a", direction: "desc" }],
      filters: [],
    });
    expect(desc.map((i) => rows[i]!.a)).toEqual(["b", "a", ""]);
  });

  it("filters before sorting", () => {
    const rows = [{ a: "10" }, { a: "2" }, { a: "1" }, { a: "20" }];
    const filters: FilterSpec[] = [{ columnId: "a", operator: "gt", value: "1" }];
    const sorts: SortSpec[] = [{ columnId: "a", direction: "asc" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts, filters });
    expect(result.map((i) => rows[i]!.a)).toEqual(["2", "10", "20"]);
  });

  it("composes multiple filters across columns with AND semantics", () => {
    const rows = [
      { a: "10", b: "x" },
      { a: "10", b: "y" },
      { a: "0", b: "x" },
    ];
    const filters: FilterSpec[] = [
      { columnId: "a", operator: "gt", value: "1" },
      { columnId: "b", operator: "equals", value: "x" },
    ];
    const result = buildViewIndex(rows.length, tableAccessor(rows), { sorts: [], filters });
    expect(result).toEqual([0]);
  });

  describe("filter groups", () => {
    const rows = [
      { name: "A1", country: "X" },
      { name: "B1", country: "X" },
      { name: "C1", country: "X" },
      { name: "A2", country: "Y" },
      { name: "B2", country: "Y" },
    ];
    const run = (filters: FilterNode[]) => buildViewIndex(rows.length, tableAccessor(rows), { sorts: [], filters });
    const nameStarts = (letter: string): FilterSpec => ({ columnId: "name", operator: "startsWith", value: letter });
    const country = (value: string): FilterSpec => ({ columnId: "country", operator: "equals", value });

    it("evaluates (name starts with A or B) and country = X", () => {
      const group: FilterGroup = { join: "or", filters: [nameStarts("A"), nameStarts("B")] };
      expect(run([country("X"), group])).toEqual([0, 1]);
    });

    it("evaluates (A and B) or (C and D) with an or group of and groups", () => {
      const table = [{ a: "1", b: "1", c: "0", d: "0" }, { a: "0", b: "0", c: "1", d: "1" }, { a: "1", b: "0", c: "1", d: "0" }];
      const eq = (columnId: string): FilterSpec => ({ columnId, operator: "equals", value: "1" });
      const tree: FilterGroup = {
        join: "or",
        filters: [{ join: "and", filters: [eq("a"), eq("b")] }, { join: "and", filters: [eq("c"), eq("d")] }],
      };
      expect(buildViewIndex(table.length, tableAccessor(table), { sorts: [], filters: [tree] })).toEqual([0, 1]);
    });

    it("a flat list combines with and", () => {
      expect(run([country("X"), nameStarts("A")])).toEqual([0]);
    });

    it("a group of the old or list equals the old or result", () => {
      expect(run([{ join: "or", filters: [nameStarts("A"), country("Y")] }])).toEqual([0, 3, 4]);
    });

    it("an empty group matches every row", () => {
      expect(run([{ join: "or", filters: [] }])).toEqual([0, 1, 2, 3, 4]);
      expect(run([{ join: "and", filters: [] }, country("Y")])).toEqual([3, 4]);
    });

    it("a negated group matches the rows its children do not", () => {
      expect(run([{ join: "or", not: true, filters: [nameStarts("A"), country("Y")] }])).toEqual([1, 2]);
      expect(run([{ join: "and", not: true, filters: [nameStarts("A"), country("X")] }])).toEqual([1, 2, 3, 4]);
      expect(run([{ join: "and", not: true, filters: [country("Y")] }])).toEqual([0, 1, 2]);
    });

    it("a negated group keeps a row whose cell is empty", () => {
      const sparse = [{ name: "A1" }, { name: "" }, { name: "B1" }];
      const filters: FilterNode[] = [{ join: "and", not: true, filters: [nameStarts("A")] }];
      expect(buildViewIndex(sparse.length, tableAccessor(sparse), { sorts: [], filters })).toEqual([1, 2]);
    });

    it("an empty group stays a no-op when negated, and nests under another negation", () => {
      expect(run([{ join: "and", not: true, filters: [] }])).toEqual([0, 1, 2, 3, 4]);
      expect(run([{ join: "and", not: true, filters: [{ join: "and", not: true, filters: [country("Y")] }] }])).toEqual([3, 4]);
      expect(run([{ join: "and", not: false, filters: [country("Y")] }])).toEqual([3, 4]);
    });

    it("pruneFilterSpecs with dropLossyNegated drops a negated group that loses a row", () => {
      const tree: FilterNode[] = [{ join: "or", not: true, filters: [nameStarts("A"), country("Y")] }, { join: "or", filters: [nameStarts("A"), country("Y")] }];
      const keep = (spec: FilterSpec) => spec.columnId !== "country";
      expect(pruneFilterSpecs(tree, keep, true)).toEqual([{ join: "or", filters: [nameStarts("A")] }]);
      expect(pruneFilterSpecs(tree, keep)).toHaveLength(2);
    });

    it("a one-child group equals its child", () => {
      expect(run([{ join: "or", filters: [country("Y")] }])).toEqual(run([country("Y")]));
    });

    it("any join other than or evaluates as and", () => {
      const group = { join: "xor", filters: [nameStarts("A"), country("Y")] } as unknown as FilterGroup;
      expect(run([group])).toEqual([3]);
    });

    it("makeFilterPredicate takes the top level as and", () => {
      const test = makeFilterPredicate(tableAccessor(rows), [country("X"), { join: "or", filters: [nameStarts("A"), nameStarts("B")] }]);
      expect(rows.map((_, row) => test(row))).toEqual([true, true, false, false, false]);
    });
  });

  it("treats undefined searchColumnIds as skipping the search filter", () => {
    const rows = [{ a: "foo" }, { a: "bar" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), {
      sorts: [],
      filters: [],
      search: "foo",
    });
    expect(result).toEqual([0, 1]);
  });

  it("treats whitespace-only search as no search", () => {
    const rows = [{ a: "foo" }, { a: "bar" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), {
      sorts: [],
      filters: [],
      search: "   ",
      searchColumnIds: ["a"],
    });
    expect(result).toEqual([0, 1]);
  });

  it("applies case-insensitive substring search across searchColumnIds", () => {
    const rows = [{ a: "Hello", b: "x" }, { a: "world", b: "y" }, { a: "z", b: "HELLO there" }];
    const result = buildViewIndex(rows.length, tableAccessor(rows), {
      sorts: [],
      filters: [],
      search: "hello",
      searchColumnIds: ["a", "b"],
    });
    expect(result).toEqual([0, 2]);
  });

  it("search reads getSearchText while filters and sort keys read getText", () => {
    const raw = ["v2", "v1", "v3"];
    const labels: Record<string, string> = { v1: "Cherry", v2: "Apple", v3: "Banana" };
    const accessor: CellAccessor = {
      getText: (rowIndex) => raw[rowIndex] ?? "",
      getSearchText: (rowIndex) => labels[raw[rowIndex] ?? ""] ?? "",
    };
    const filters: FilterSpec[] = [{ filterId: "f", columnId: "a", operator: "isAnyOf", value: ["v1", "v2"] }];
    expect(buildViewIndex(raw.length, accessor, { sorts: [{ columnId: "a", direction: "asc" }], filters })).toEqual([1, 0]);
    expect(buildViewIndex(raw.length, accessor, { sorts: [], filters: [], search: "cherry", searchColumnIds: ["a"] })).toEqual([1]);
    expect(buildViewIndex(raw.length, accessor, { sorts: [], filters: [], search: "v1", searchColumnIds: ["a"] })).toEqual([]);
  });

  it("uses accessor.compare when provided for a column", () => {
    const rows = [{ a: "x" }, { a: "y" }, { a: "z" }];
    const accessor: CellAccessor = {
      getText: (rowIndex, columnId) => rows[rowIndex]?.[columnId as "a"] ?? "",
      compare: (columnId) => (columnId === "a" ? (a, b) => b - a : undefined),
    };
    const result = buildViewIndex(rows.length, accessor, {
      sorts: [{ columnId: "a", direction: "asc" }],
      filters: [],
    });
    // custom comparator reverses by row index regardless of text
    expect(result).toEqual([2, 1, 0]);
  });

  it("fetches getText O(n) times for a default-compare sort, not O(n log n)", () => {
    const n = 500;
    const rows = Array.from({ length: n }, (_, i) => ({ a: String(n - i) }));
    const getText = vi.fn((rowIndex: number, columnId: string) => rows[rowIndex]?.[columnId as "a"] ?? "");
    const accessor: CellAccessor = { getText };
    const sorts: SortSpec[] = [{ columnId: "a", direction: "asc" }];

    buildViewIndex(rows.length, accessor, { sorts, filters: [] });

    // decorate-sort-once: exactly one getText call per row for the sorted column, regardless of
    // how many pairwise comparisons the underlying sort makes.
    expect(getText).toHaveBeenCalledTimes(n);
  });

  it("applies the direction multiplier to a custom accessor.compare", () => {
    const rows = [{ a: "x" }, { a: "y" }, { a: "z" }];
    const accessor: CellAccessor = {
      getText: (rowIndex, columnId) => rows[rowIndex]?.[columnId as "a"] ?? "",
      compare: (columnId) => (columnId === "a" ? (a, b) => a - b : undefined),
    };
    const result = buildViewIndex(rows.length, accessor, {
      sorts: [{ columnId: "a", direction: "desc" }],
      filters: [],
    });
    // dir=-1 flips the custom comparator's natural ascending-by-index order
    expect(result).toEqual([2, 1, 0]);
  });

  // #85: the wired cell-type `compare` is the fix for these two — the collator segments digit runs,
  // so it orders the decimal part as a separate integer and treats "-" as punctuation.
  it("sorts decimals in true numeric order through a resolved comparator", () => {
    const values = [1.5, 1.25, 1.9, 10.1, 2];
    const accessor: CellAccessor = {
      getText: (rowIndex) => String(values[rowIndex]),
      compare: () => (a, b) => values[a]! - values[b]!,
    };
    const result = buildViewIndex(values.length, accessor, { sorts: [{ columnId: "a", direction: "asc" }], filters: [] });
    expect(result.map((row) => values[row])).toEqual([1.25, 1.5, 1.9, 2, 10.1]);
    // The text path is the documented-wrong ordering this fix replaces.
    const textOnly = buildViewIndex(values.length, { getText: accessor.getText }, { sorts: [{ columnId: "a", direction: "asc" }], filters: [] });
    expect(textOnly.map((row) => values[row])).toEqual([1.5, 1.9, 1.25, 2, 10.1]);
  });

  it("sorts negatives in true numeric order through a resolved comparator", () => {
    const values = [-5, 3, -10, 0];
    const accessor: CellAccessor = {
      getText: (rowIndex) => String(values[rowIndex]),
      compare: () => (a, b) => values[a]! - values[b]!,
    };
    const result = buildViewIndex(values.length, accessor, { sorts: [{ columnId: "a", direction: "asc" }], filters: [] });
    expect(result.map((row) => values[row])).toEqual([-10, -5, 0, 3]);
  });

  it("keeps empty cells last in BOTH directions under a resolved comparator", () => {
    const values: (number | null)[] = [2, null, 1];
    const accessor: CellAccessor = {
      getText: (rowIndex) => (values[rowIndex] == null ? "" : String(values[rowIndex])),
      compare: () => (a, b) => (values[a] as number) - (values[b] as number),
      isEmpty: (rowIndex) => values[rowIndex] == null,
    };
    expect(buildViewIndex(3, accessor, { sorts: [{ columnId: "a", direction: "asc" }], filters: [] })).toEqual([2, 0, 1]);
    expect(buildViewIndex(3, accessor, { sorts: [{ columnId: "a", direction: "desc" }], filters: [] })).toEqual([0, 2, 1]);
  });

  it("falls back to the getText emptiness rule when the accessor has no isEmpty", () => {
    const texts = ["b", "", "a"];
    const accessor: CellAccessor = {
      getText: (rowIndex) => texts[rowIndex]!,
      compare: () => (a, b) => texts[a]!.localeCompare(texts[b]!),
    };
    // row 1 is empty by the getText rule, so it lands last despite the comparator ranking "" first.
    expect(buildViewIndex(3, accessor, { sorts: [{ columnId: "a", direction: "asc" }], filters: [] })).toEqual([2, 0, 1]);
  });
});

describe("findSearchMatches", () => {
  it("returns matches in row-major order", () => {
    const rows = [
      { a: "foo", b: "bar" },
      { a: "foobar", b: "baz" },
      { a: "qux", b: "foo" },
    ];
    const matches = findSearchMatches(rows.length, tableAccessor(rows), "foo", ["a", "b"]);
    expect(matches).toEqual([
      { row: 0, columnId: "a" },
      { row: 1, columnId: "a" },
      { row: 2, columnId: "b" },
    ]);
  });

  it("is case-insensitive", () => {
    const rows = [{ a: "FOO" }];
    const matches = findSearchMatches(rows.length, tableAccessor(rows), "foo", ["a"]);
    expect(matches).toEqual([{ row: 0, columnId: "a" }]);
  });

  it("returns no matches for blank search", () => {
    const rows = [{ a: "foo" }];
    expect(findSearchMatches(rows.length, tableAccessor(rows), "  ", ["a"])).toEqual([]);
  });

  it("omitted maxMatches keeps scanning the full dataset (no behavior change)", () => {
    const rows = Array.from({ length: 10 }, () => ({ a: "foo" }));
    const matches = findSearchMatches(rows.length, tableAccessor(rows), "foo", ["a"]);
    expect(matches).toHaveLength(10);
  });

  it("stops collecting once maxMatches is reached (early exit)", () => {
    const rows = Array.from({ length: 10 }, () => ({ a: "foo" }));
    const matches = findSearchMatches(rows.length, tableAccessor(rows), "foo", ["a"], 3);
    expect(matches).toEqual([
      { row: 0, columnId: "a" },
      { row: 1, columnId: "a" },
      { row: 2, columnId: "a" },
    ]);
  });

  it("early exit can land mid-row across multiple search columns", () => {
    const rows = [
      { a: "foo", b: "foo" },
      { a: "foo", b: "foo" },
    ];
    const matches = findSearchMatches(rows.length, tableAccessor(rows), "foo", ["a", "b"], 3);
    expect(matches).toEqual([
      { row: 0, columnId: "a" },
      { row: 0, columnId: "b" },
      { row: 1, columnId: "a" },
    ]);
  });

  it("matches getSearchText when the accessor provides it", () => {
    const accessor: CellAccessor = { getText: () => "v1", getSearchText: () => "Cherry" };
    expect(findSearchMatches(1, accessor, "cherry", ["a"])).toEqual([{ row: 0, columnId: "a" }]);
    expect(findSearchMatches(1, accessor, "v1", ["a"])).toEqual([]);
  });

  it("never exceeds maxMatches even when the dataset has far more hits", () => {
    const rows = Array.from({ length: 1000 }, () => ({ a: "needle" }));
    const matches = findSearchMatches(rows.length, tableAccessor(rows), "needle", ["a"], 5);
    expect(matches).toHaveLength(5);
  });
});

describe("custom filter.match (raw-value predicate)", () => {
  // raw values are numbers, but getText stringifies them — the built-in matcher can't see the type
  const values = [10, 25, 300];
  const rawAccessor: CellAccessor = {
    getText: (rowIndex) => String(values[rowIndex]!),
    getValue: (rowIndex) => values[rowIndex],
    filterMatch: (columnId) => (columnId === "n" ? (value: unknown, _filter: FilterSpec) => typeof value === "number" && value >= 100 : undefined),
  };

  it("makeFilterTest prefers the column's filter.match over the built-in text matcher", () => {
    const filter: FilterSpec = { columnId: "n", operator: "gte", value: "100" };
    const test = makeFilterTest(rawAccessor, filter);
    // built-in matcher on "10"/"25"/"300" with gte 100: "10"<, "25"<, "300">= → only row 2
    expect(test(0)).toBe(false);
    expect(test(1)).toBe(false);
    expect(test(2)).toBe(true);
  });

  it("falls back to the built-in text matcher when the accessor has no getValue", () => {
    const textOnly: CellAccessor = {
      getText: (rowIndex) => String(values[rowIndex]!),
      filterMatch: rawAccessor.filterMatch,
    };
    const filter: FilterSpec = { columnId: "n", operator: "gte", value: "100" };
    const test = makeFilterTest(textOnly, filter);
    expect([test(0), test(1), test(2)]).toEqual([false, false, true]);
  });

  it("buildViewIndex filters by the raw value through filter.match", () => {
    const filter: FilterSpec = { columnId: "n", operator: "gte", value: "100" };
    const result = buildViewIndex(values.length, rawAccessor, { sorts: [], filters: [filter] });
    expect(result).toEqual([2]);
  });

  it("makeFilterPredicate (incremental path) agrees with buildViewIndex on filter.match", () => {
    const filter: FilterSpec = { columnId: "n", operator: "gte", value: "100" };
    const predicate = makeFilterPredicate(rawAccessor, [filter]);
    const surviving = values.map((_, row) => row).filter(predicate);
    expect(surviving).toEqual([2]);
  });

  const throwingMatch = () => {
    throw new Error("boom");
  };
  const throwing = textAccessorFor([{ id: "n", header: "N", accessorFn: (row: unknown) => row, filter: { match: throwingMatch } }] as never, values);

  it("a thrown filter.match fails the row for that filter", () => {
    const filter: FilterSpec = { columnId: "n", operator: "contains", value: "1" };
    expect(buildViewIndex(values.length, throwing, { sorts: [], filters: [filter] })).toEqual([]);
  });

  it("a thrown filter.match inside a not group fails its leaf, so the group passes the row", () => {
    const negated: FilterGroup = { filterId: "g", join: "and", not: true, filters: [{ columnId: "n", operator: "contains", value: "1" }] };
    expect(buildViewIndex(values.length, throwing, { sorts: [], filters: [negated] })).toEqual([0, 1, 2]);
    expect(values.map((_, row) => row).filter(makeFilterPredicate(throwing, [negated]))).toEqual([0, 1, 2]);
  });
});
