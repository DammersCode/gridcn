import { describe, expect, it } from "vitest";
import type { FilterNode, FilterOperator, FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { MAX_SET_FILTER_ENTRIES, checkedKeysFromFilters, planServerSetFilter, planSetFilter, planSetValuesToggles, setValuesOperator } from "./apply-set-filter";

const BOTH: FilterOperator[] = ["contains", "isAnyOf", "isNoneOf"];
const keys = ["a", "b", "c", "d", "e", "f"];

const plan = (checked: string[], filters: FilterNode[] = [], allowed: readonly FilterOperator[] = BOTH, allKeys = keys) =>
  planSetFilter({ filters, columnId: "city", keys: allKeys, checked: new Set(checked), allowed });

describe("planSetFilter", () => {
  it("stores isAnyOf for a short checked list", () => {
    expect(plan(["a", "b"])).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["a", "b"] }] });
  });

  it("stores isNoneOf for a short unchecked list", () => {
    expect(plan(["a", "b", "c", "d", "e"])).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["f"] }] });
  });

  it("stores isAnyOf when the column allows no isNoneOf", () => {
    const result = plan(["a", "b", "c", "d", "e"], [], ["isAnyOf"]);
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["a", "b", "c", "d", "e"] }] });
  });

  it("stores isNoneOf when the column allows no isAnyOf", () => {
    const result = plan(["a"], [], ["isNoneOf"]);
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["b", "c", "d", "e", "f"] }] });
  });

  it("keeps the existing operator on a tie and prefers isAnyOf without one", () => {
    expect(plan(["a", "b", "c"])).toMatchObject({ filters: [{ operator: "isAnyOf" }] });
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isNoneOf", value: ["d"] }];
    expect(plan(["a", "b", "c"], existing)).toMatchObject({ filters: [{ operator: "isNoneOf", value: ["d", "e", "f"] }] });
  });

  it("removes the set entry when every value is checked", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["a"] }];
    expect(plan(keys, existing)).toEqual({ status: "apply", filters: [] });
  });

  it("does nothing when every value is checked and no set entry exists", () => {
    expect(plan(keys)).toEqual({ status: "unchanged" });
  });

  it("blocks apply while nothing is checked", () => {
    expect(plan([])).toEqual({ status: "blocked", reason: "none-checked" });
  });

  it("replaces every set entry of the column and keeps all other filters in place", () => {
    const filters: FilterSpec[] = [
      { columnId: "age", operator: "gt", value: "3" },
      { filterId: "x", columnId: "city", operator: "isAnyOf", value: ["a"] },
      { columnId: "city", operator: "contains", value: "z" },
      { columnId: "city", operator: "isNoneOf", value: ["b"] },
      { columnId: "other", operator: "isAnyOf", value: ["q"] },
    ];
    expect(plan(["c", "d"], filters)).toEqual({
      status: "apply",
      filters: [
        { columnId: "age", operator: "gt", value: "3" },
        { columnId: "city", operator: "isAnyOf", value: ["c", "d"] },
        { columnId: "city", operator: "contains", value: "z" },
        { columnId: "other", operator: "isAnyOf", value: ["q"] },
      ],
    });
  });

  it("appends the entry after the other filters when none existed", () => {
    const filters: FilterSpec[] = [{ columnId: "age", operator: "gt", value: "3" }];
    expect(plan(["a"], filters)).toMatchObject({ filters: [filters[0], { columnId: "city", operator: "isAnyOf", value: ["a"] }] });
  });

  it("reports unchanged when the selection equals the stored entry", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["a", "b"] }];
    expect(plan(["a", "b"], existing)).toEqual({ status: "unchanged" });
    expect(plan(["b", "a"], existing)).toEqual({ status: "unchanged" });
  });

  it("blocks a stored list above the entry cap and allows exactly the cap", () => {
    const many = Array.from({ length: 2 * MAX_SET_FILTER_ENTRIES + 4 }, (_, i) => `v${i}`);
    const onlyAny: readonly FilterOperator[] = ["isAnyOf"];
    const over = plan(many.slice(0, MAX_SET_FILTER_ENTRIES + 1), [], onlyAny, many);
    expect(over).toEqual({ status: "blocked", reason: "too-many" });
    const atCap = plan(many.slice(0, MAX_SET_FILTER_ENTRIES), [], onlyAny, many);
    expect(atCap.status).toBe("apply");
  });

  it("keeps stored values that are not in the list when the operator stays", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["a", "gone"] }];
    expect(plan(["a", "b"], existing)).toMatchObject({ filters: [{ operator: "isAnyOf", value: ["a", "b", "gone"] }] });
  });
});

describe("planSetFilter with stored values of another case", () => {
  const keys2 = ["open", "closed"];

  it("treats a stored value as known regardless of case", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["Open"] }];
    expect(plan(["closed"], existing, BOTH, keys2)).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["closed"] }] });
  });

  it("reports unchanged when the stored list differs only in case", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["Open"] }];
    expect(plan(["open"], existing, BOTH, keys2)).toEqual({ status: "unchanged" });
  });
});

describe("planSetFilter with values outside the list", () => {
  it("reduces an isNoneOf to its outside values when every listed value is checked", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isNoneOf", value: ["a", "paris"] }];
    expect(plan(keys, existing)).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["paris"] }] });
  });

  it("reports unchanged when an isNoneOf holds only outside values", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isNoneOf", value: ["paris"] }];
    expect(plan(keys, existing)).toEqual({ status: "unchanged" });
  });

  it("removes an isNoneOf without outside values", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isNoneOf", value: ["a"] }];
    expect(plan(keys, existing)).toEqual({ status: "apply", filters: [] });
  });

  it("writes an explicit list for an isAnyOf with outside values", () => {
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["a", "paris"] }];
    expect(plan(keys, existing)).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: [...keys, "paris"] }] });
  });

  it("blocks the explicit list above the entry cap", () => {
    const many = Array.from({ length: MAX_SET_FILTER_ENTRIES }, (_, i) => `v${i}`);
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: [many[0]!, "paris"] }];
    expect(plan(many, existing, BOTH, many)).toEqual({ status: "blocked", reason: "too-many" });
  });
});

describe("checkedKeysFromFilters", () => {
  it("checks every key without a set entry", () => {
    expect([...checkedKeysFromFilters([{ columnId: "city", operator: "contains", value: "x" }], "city", keys)]).toEqual(keys);
  });

  it("checks the listed keys for isAnyOf, case-insensitively", () => {
    const filters: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["A", "c"] }];
    expect([...checkedKeysFromFilters(filters, "city", keys)]).toEqual(["a", "c"]);
  });

  it("unchecks the listed keys for isNoneOf and intersects several entries", () => {
    const filters: FilterSpec[] = [
      { columnId: "city", operator: "isNoneOf", value: ["a"] },
      { columnId: "city", operator: "isAnyOf", value: ["a", "b", "c"] },
    ];
    expect([...checkedKeysFromFilters(filters, "city", keys)]).toEqual(["b", "c"]);
  });

  it("writes the original text of each key into the filter values", () => {
    const texts = new Map([["a", "Alpha"], ["b", "Beta"], ["f", "Foxtrot"]]);
    const run = (checked: string[]) => planSetFilter({ filters: [], columnId: "city", keys, texts, checked: new Set(checked), allowed: BOTH });
    expect(run(["a", "b"])).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["Alpha", "Beta"] }] });
    expect(run(["a", "b", "c", "d", "e"])).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["Foxtrot"] }] });
  });

  it("treats a stored value that differs in case as unchanged", () => {
    const cityKeys = ["alpha", "beta", "gamma", "delta", "epsilon"];
    const texts = new Map([["alpha", "Alpha"], ["beta", "Beta"]]);
    const existing: FilterSpec[] = [{ columnId: "city", operator: "isAnyOf", value: ["alpha", "BETA"] }];
    expect(planSetFilter({ filters: existing, columnId: "city", keys: cityKeys, texts, checked: new Set(["alpha", "beta"]), allowed: BOTH })).toEqual({ status: "unchanged" });
    expect(checkedKeysFromFilters(existing, "city", cityKeys)).toEqual(new Set(["alpha", "beta"]));
  });
});

describe("set filter rows inside a group", () => {
  const inGroup: FilterNode = { filterId: "g", join: "or", filters: [{ columnId: "city", operator: "isAnyOf", value: ["a"] }, { columnId: "age", operator: "gt", value: "1" }] };

  it("checkedKeysFromFilters ignores them", () => {
    expect([...checkedKeysFromFilters([inGroup], "city", keys)]).toEqual(keys);
  });

  it("planSetFilter keeps the group untouched and appends its own top-level entry", () => {
    expect(plan(["a", "b"], [inGroup])).toEqual({
      status: "apply",
      filters: [inGroup, { columnId: "city", operator: "isAnyOf", value: ["a", "b"] }],
    });
  });

  it("planSetFilter reports unchanged when only a group holds the column and every value is checked", () => {
    expect(plan(keys, [inGroup])).toEqual({ status: "unchanged" });
  });
});

describe("planServerSetFilter", () => {
  const known = new Map([["a", "A"], ["b", "B"], ["c", "C"]]);
  const serverPlan = (checked: string[], filters: FilterNode[] = [], allowed: readonly FilterOperator[] = BOTH) =>
    planServerSetFilter({ filters, columnId: "city", known, checked: new Set(checked), allowed });

  it("stores isAnyOf with the checked texts when no isNoneOf entry exists", () => {
    expect(serverPlan(["a", "b", "c"])).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["A", "B", "C"] }] });
  });

  it("blocks when nothing is checked", () => {
    expect(serverPlan([])).toEqual({ status: "blocked", reason: "none-checked" });
  });

  it("keeps an existing value the list does not show", () => {
    const existing: FilterNode[] = [{ columnId: "city", operator: "isAnyOf", value: ["a", "zed"] }];
    expect(serverPlan(["a", "b"], existing)).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["A", "B", "zed"] }] });
  });

  it("keeps isNoneOf for an existing exclusion and lists the unchecked texts", () => {
    const existing: FilterNode[] = [{ columnId: "city", operator: "isNoneOf", value: ["b", "zed"] }];
    expect(serverPlan(["a"], existing)).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["B", "C", "zed"] }] });
  });

  it("removes the exclusion when every listed value is checked again and none is hidden", () => {
    const existing: FilterNode[] = [{ columnId: "city", operator: "isNoneOf", value: ["b"] }];
    expect(serverPlan(["a", "b", "c"], existing)).toEqual({ status: "apply", filters: [] });
  });

  it("is unchanged when the entry would not move", () => {
    const existing: FilterNode[] = [{ columnId: "city", operator: "isAnyOf", value: ["A"] }];
    expect(serverPlan(["a"], existing)).toEqual({ status: "unchanged" });
  });

  it("blocks past the entry cap", () => {
    const many = new Map(Array.from({ length: MAX_SET_FILTER_ENTRIES + 1 }, (_, i) => [`k${i}`, `K${i}`] as const));
    const result = planServerSetFilter({ filters: [], columnId: "city", known: many, checked: new Set(many.keys()), allowed: BOTH });
    expect(result).toEqual({ status: "blocked", reason: "too-many" });
  });

  it("keeps other filters in place", () => {
    const other: FilterNode = { columnId: "age", operator: "gt", value: "3" };
    const result = serverPlan(["a"], [other]);
    expect(result).toEqual({ status: "apply", filters: [other, { columnId: "city", operator: "isAnyOf", value: ["A"] }] });
  });
});

describe("planServerSetFilter on a column without isAnyOf", () => {
  it("writes isNoneOf of the unchecked texts", () => {
    const known = new Map([["a", "A"], ["b", "B"], ["c", "C"]]);
    const result = planServerSetFilter({ filters: [], columnId: "city", known, checked: new Set(["a"]), allowed: ["isNoneOf"] });
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["B", "C"] }] });
  });
});

describe("planServerSetFilter with coded values", () => {
  it("writes the value of a checked entry, not its label", () => {
    const known = new Map([["de", "DE"], ["fr", "FR"]]);
    const plan = planServerSetFilter({ filters: [], columnId: "country", known, checked: new Set(["de"]), allowed: ["isAnyOf", "isNoneOf"] });
    expect(plan).toEqual({ status: "apply", filters: [{ columnId: "country", operator: "isAnyOf", value: ["DE"] }] });
  });
});

describe("operator choice", () => {
  it("writes isNoneOf for a short checked list when the choice is isNoneOf", () => {
    const result = planSetFilter({ filters: [], columnId: "city", keys, checked: new Set(["a", "b"]), allowed: BOTH, operator: "isNoneOf" });
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["c", "d", "e", "f"] }] });
  });

  it("writes isAnyOf for a long checked list when the choice is isAnyOf", () => {
    const result = planSetFilter({ filters: [], columnId: "city", keys, checked: new Set(["a", "b", "c", "d", "e"]), allowed: BOTH, operator: "isAnyOf" });
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["a", "b", "c", "d", "e"] }] });
  });

  it("falls back to the automatic pick when the column does not allow the choice", () => {
    const result = planSetFilter({ filters: [], columnId: "city", keys, checked: new Set(["a", "b"]), allowed: ["isAnyOf"], operator: "isNoneOf" });
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isAnyOf", value: ["a", "b"] }] });
  });

  it("lists the unchecked texts of a server list under isNoneOf", () => {
    const known = new Map([["a", "A"], ["b", "B"], ["c", "C"]]);
    const result = planServerSetFilter({ filters: [], columnId: "city", known, checked: new Set(["a"]), allowed: BOTH, operator: "isNoneOf" });
    expect(result).toEqual({ status: "apply", filters: [{ columnId: "city", operator: "isNoneOf", value: ["B", "C"] }] });
  });
});

describe("planSetValuesToggles", () => {
  const anyRow: FilterSpec = { filterId: "y", columnId: "tags", operator: "isAnyOf", value: ["blue", "green", "teal"] };
  const noneRow: FilterSpec = { filterId: "n", columnId: "tags", operator: "isNoneOf", value: ["red", "purple"] };
  const known = new Map([["blue", "blue"], ["green", "green"], ["red", "red"]]);
  const run = (filters: FilterNode[], toggles: [string, boolean][]) => planSetValuesToggles({ filters, columnId: "tags", known, toggles: new Map(toggles) });

  it("leaves a column with at most one set row to the other planners", () => {
    expect(run([noneRow], [["green", false]])).toBeUndefined();
  });

  it("adds an unchecked value to the isNoneOf row and keeps every other value of both rows", () => {
    expect(run([anyRow, noneRow], [["green", false]])).toEqual({ status: "apply", filters: [anyRow, { ...noneRow, value: ["red", "purple", "green"] }] });
  });

  it("adds a checked value to every isAnyOf row, takes it out of the isNoneOf rows, and drops an emptied isNoneOf row", () => {
    const other: FilterSpec = { columnId: "age", operator: "gt", value: "3" };
    const onlyRed: FilterSpec = { ...noneRow, value: ["red"] };
    expect(run([anyRow, other, onlyRed], [["red", true]])).toEqual({ status: "apply", filters: [{ ...anyRow, value: ["blue", "green", "teal", "red"] }, other] });
  });

  it("takes an unchecked value out of the isAnyOf rows when the column holds no isNoneOf row", () => {
    const second: FilterSpec = { columnId: "tags", operator: "isAnyOf", value: ["green", "blue"] };
    expect(run([anyRow, second], [["green", false]])).toEqual({ status: "apply", filters: [{ ...anyRow, value: ["blue", "teal"] }, { ...second, value: ["blue"] }] });
  });

  it("leaves a set row without choices alone: every value reads checked and a toggle applies", () => {
    const blank: FilterSpec = { filterId: "b", columnId: "tags", operator: "isAnyOf", value: [] };
    expect(checkedKeysFromFilters([blank], "tags", ["blue", "red"])).toEqual(new Set(["blue", "red"]));
    expect(run([blank, noneRow], [["green", false]])).toBeUndefined();
    expect(planSetFilter({ filters: [blank], columnId: "tags", keys: ["blue", "red"], checked: new Set(["blue"]), allowed: BOTH })).toEqual({ status: "apply", filters: [blank, { columnId: "tags", operator: "isAnyOf", value: ["blue"] }] });
  });

  it("reports unchanged for a toggle that matches the rows, and blocks when nothing stays checked", () => {
    expect(run([anyRow, noneRow], [["green", true], ["red", false]])).toEqual({ status: "unchanged" });
    expect(run([anyRow, noneRow], [["blue", false], ["green", false]])).toEqual({ status: "blocked", reason: "none-checked" });
  });

  it("blocks a row past the entry cap", () => {
    const full: FilterSpec = { ...noneRow, value: Array.from({ length: MAX_SET_FILTER_ENTRIES }, (_, i) => `v${i}`) };
    expect(run([anyRow, full], [["green", false]])).toEqual({ status: "blocked", reason: "too-many" });
  });
});

describe("setValuesOperator", () => {
  const noneRow: FilterSpec = { columnId: "tags", operator: "isNoneOf", value: ["red", "purple"] };

  it("picks isAnyOf, or isNoneOf when the column holds a top-level isNoneOf row", () => {
    expect(setValuesOperator([], "tags")).toBe("isAnyOf");
    expect(setValuesOperator([{ columnId: "tags", operator: "isAnyOf", value: ["red"] }], "tags")).toBe("isAnyOf");
    expect(setValuesOperator([noneRow], "tags")).toBe("isNoneOf");
    expect(setValuesOperator([{ join: "and", filters: [noneRow] }], "tags")).toBe("isAnyOf");
  });

  it("keeps the never-loaded values of a server isNoneOf row, and leaves the row unchanged without a toggle", () => {
    const known = new Map([["blue", "blue"], ["green", "green"], ["red", "red"]]);
    const filters = [noneRow];
    const serverPlan = (checked: string[]) =>
      planServerSetFilter({ filters, columnId: "tags", known, checked: new Set(checked), allowed: BOTH, operator: setValuesOperator(filters, "tags") });
    expect(serverPlan(["blue"])).toEqual({ status: "apply", filters: [{ columnId: "tags", operator: "isNoneOf", value: ["green", "red", "purple"] }] });
    expect(serverPlan(["blue", "green"])).toEqual({ status: "unchanged" });
  });
});
