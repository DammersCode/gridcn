import fc from "fast-check";
import { vi, describe, expect, it } from "vitest";
import type { FilterNode, FilterSpec, SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { MAX_SPEC_SORTS } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { parseFilterState, serializeFilterState } from "./filter-param";
import { parseGroupBy, serializeGroupBy } from "./group-param";
import { MAX_URL_PAGE, parsePage, serializePage } from "./page-param";
import { parseSortState, serializeSortState } from "./sort-param";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const RUNS = { seed: 20261207, numRuns: 300 };

// the separators and escape characters of every param format, plus text that percent-decoding could trip on
const textArb = fc.oneof(
  fc.string({ maxLength: 6 }),
  fc.array(fc.constantFrom("a", "Z", " ", ":", ",", "|", "~", "%", "%25", "[", "]", "[or", "é", "日"), { maxLength: 5 }).map((parts) => parts.join("")),
);
const idArb = textArb.filter((id) => id !== "");

const leafArb: fc.Arbitrary<FilterSpec> = fc.oneof(
  fc.record({ columnId: idArb, operator: fc.constantFrom("equals", "contains", "startsWith", "gt", "lte"), value: textArb }),
  fc.record({ columnId: idArb, operator: fc.constantFrom("empty", "notEmpty"), value: fc.constant("") }),
  fc.record({ columnId: idArb, operator: fc.constant("isBetween"), value: fc.tuple(textArb, textArb) }),
  fc.record({ columnId: idArb, operator: fc.constantFrom("isAnyOf", "isNoneOf"), value: fc.array(textArb, { minLength: 1, maxLength: 4 }) }),
);
const groupArb = (child: fc.Arbitrary<FilterNode>): fc.Arbitrary<FilterNode> =>
  fc.record({ join: fc.constantFrom("and" as const, "or" as const), not: fc.boolean(), filters: fc.array(child, { minLength: 1, maxLength: 4 }) }).map(({ not, ...group }) => (not ? { ...group, not } : group));
// a group nests one more group at most, as the URL format writes
const nodeArb: fc.Arbitrary<FilterNode> = fc.oneof({ arbitrary: leafArb, weight: 4 }, { arbitrary: groupArb(fc.oneof({ arbitrary: leafArb, weight: 3 }, { arbitrary: groupArb(leafArb), weight: 1 })), weight: 1 });

function leafCount(nodes: readonly FilterNode[]): number {
  return nodes.reduce((n, node) => n + ("filters" in node ? leafCount(node.filters) : 1), 0);
}
function groupCount(nodes: readonly FilterNode[]): number {
  return nodes.reduce((n, node) => n + ("filters" in node ? 1 + groupCount(node.filters) : 0), 0);
}
// up to the 64-filter and 16-group caps of the URL format, with the last leaves often inside a group
const atCapArb = fc
  .tuple(fc.integer({ min: 1, max: 4 }), fc.constantFrom("and" as const, "or" as const), fc.boolean())
  .chain(([inGroup, join, not]) =>
    fc.tuple(fc.array(leafArb, { minLength: 64 - inGroup, maxLength: 64 - inGroup }), fc.array(leafArb, { minLength: inGroup, maxLength: inGroup })).map(([leaves, grouped]): FilterNode[] => [...leaves, { join, filters: grouped, ...(not ? { not } : {}) }]),
  );
const filtersArb = fc.oneof(
  fc
    .tuple(fc.array(leafArb, { maxLength: 62 }), fc.array(nodeArb, { maxLength: 6 }))
    .map(([leaves, nodes]) => [...leaves, ...nodes])
    .filter((nodes) => leafCount(nodes) <= 64 && groupCount(nodes) <= 16),
  atCapArb,
);

describe("URL params round-trip", () => {
  it("a filter tree within the caps reads back as written", () => {
    fc.assert(
      fc.property(filtersArb, (filters) => {
        expect(parseFilterState(serializeFilterState(filters))).toEqual(filters);
      }),
      RUNS,
    );
  });

  it("a sort list with distinct column ids reads back as written, up to the sort cap", () => {
    const sortsArb: fc.Arbitrary<SortSpec[]> = fc.uniqueArray(fc.record({ columnId: idArb, direction: fc.constantFrom("asc" as const, "desc" as const) }), { maxLength: MAX_SPEC_SORTS + 2, selector: (s) => s.columnId });
    fc.assert(
      fc.property(sortsArb, (sorts) => {
        expect(parseSortState(serializeSortState(sorts))).toEqual(sorts.slice(0, MAX_SPEC_SORTS));
      }),
      RUNS,
    );
  });

  it("a group-by list with distinct column ids reads back as written", () => {
    fc.assert(
      fc.property(fc.uniqueArray(idArb, { maxLength: 4 }), (groupBy) => {
        expect(parseGroupBy(serializeGroupBy(groupBy))).toEqual(groupBy);
      }),
      RUNS,
    );
  });

  it("a page reads back clamped to 1 through MAX_URL_PAGE", () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: -5, max: 50 }), fc.integer({ min: MAX_URL_PAGE - 3, max: Number.MAX_SAFE_INTEGER })), (page) => {
        expect(parsePage(serializePage(page))).toBe(Math.min(Math.max(page, 1), MAX_URL_PAGE));
      }),
      RUNS,
    );
  });
});
