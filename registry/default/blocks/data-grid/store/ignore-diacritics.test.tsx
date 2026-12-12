import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef, FilterSpec } from "../types";
import { createFilterMatcher, matchesFilter } from "../sort-filter/matches-filter";
import { createFilterTreeMatcher } from "../sort-filter/build-view-index";
import { createTextMatcher } from "../sort-filter/find-search-matches";
import { DataGridProvider, useDataGridActions, useDataGridSearchMatches, useDataGridViewIndex } from "../store";

const filterCases: [FilterSpec, string, boolean][] = [
  [{ columnId: "c", operator: "contains", value: "jose" }, "José", true],
  [{ columnId: "c", operator: "equals", value: "zoe" }, "Zoë", true],
  [{ columnId: "c", operator: "startsWith", value: "Ange" }, "Ångel", true],
  [{ columnId: "c", operator: "isAnyOf", value: ["Muller"] }, "Müller", false],
  [{ columnId: "c", operator: "notContains", value: "josé" }, "Jose", false],
  [{ columnId: "c", operator: "contains", value: "jose" }, "Joseph", true],
  [{ columnId: "c", operator: "contains", value: "jose" }, "Jesus", false],
  [{ columnId: "c", operator: "equals", value: "мои" }, "мой", true],
  [{ columnId: "c", operator: "equals", value: "lodz" }, "Łódź", false],
  [{ columnId: "c", operator: "equals", value: "か" }, "が", false],
];

describe("ignoreDiacritics in the matchers", () => {
  it.each(filterCases)("filter %o on %s gives %s", (filter, text, expected) => {
    expect(matchesFilter(text, filter, { ignoreDiacritics: true })).toBe(expected);
    expect(createFilterMatcher(filter, { ignoreDiacritics: true })(text)).toBe(expected);
  });

  it("reaches the filter tree matcher through optionsOf", () => {
    const test = createFilterTreeMatcher<string>([{ columnId: "c", operator: "contains", value: "jose" }], { getText: (row) => row, optionsOf: () => ({ ignoreDiacritics: true }) });
    expect(test("José")).toBe(true);
  });

  it("keeps accents by default", () => {
    expect(createFilterMatcher({ columnId: "c", operator: "contains", value: "jose" })("José")).toBe(false);
    expect(createTextMatcher("jose")!("José")).toBe(false);
  });

  it("folds the quick search text, with matchCase and wholeCell", () => {
    expect(createTextMatcher("jose", { ignoreDiacritics: true })!("José Ruiz")).toBe(true);
    expect(createTextMatcher("Jose", { ignoreDiacritics: true, matchCase: true })!("josé")).toBe(false);
    expect(createTextMatcher("jose", { ignoreDiacritics: true, wholeCell: true })!("JOSÉ")).toBe(true);
  });
});

type Row = { id: string; name: string };
const rows: Row[] = [
  { id: "a", name: "José" },
  { id: "b", name: "Jesus" },
  { id: "c", name: "Jose" },
];
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

function harness(initial: { ignoreDiacritics?: boolean; searchMode?: "filter" | "highlight"; sortMode?: "server"; defaultPageSize?: number }) {
  let props = initial;
  const hook = renderHook(() => ({ actions: useDataGridActions(), viewIndex: useDataGridViewIndex(), matches: useDataGridSearchMatches() }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} {...props}>
        {children}
      </DataGridProvider>
    ),
  });
  const setProps = (next: typeof initial) => {
    props = next;
    hook.rerender();
  };
  return { ...hook, setProps };
}

describe("ignoreDiacritics on the grid", () => {
  it.each([
    { setup: "a local array", props: {}, expected: [0, 2] },
    { setup: "a server sort, which leaves the filter on the client", props: { sortMode: "server" as const }, expected: [0, 2] },
    { setup: "a paginated view", props: { defaultPageSize: 1 }, expected: [0] },
  ])("lets a column filter find accented text on $setup", ({ props, expected }) => {
    const { result } = harness({ ignoreDiacritics: true, ...props });
    act(() => result.current.actions.setFilterState([{ columnId: "name", operator: "contains", value: "jose" }]));
    expect(result.current.viewIndex).toEqual(expected);
  });

  it("lets the quick search narrow to accented text", () => {
    const { result } = harness({ ignoreDiacritics: true });
    act(() => result.current.actions.setSearchText("jose"));
    expect(result.current.viewIndex).toEqual([0, 2]);
  });

  it("lets the quick search highlight accented text", () => {
    const { result } = harness({ ignoreDiacritics: true, searchMode: "highlight" });
    act(() => result.current.actions.setSearchText("jose"));
    expect(result.current.matches.map((m) => m.rowId)).toEqual(["a", "c"]);
  });

  it("keeps accents again when the prop turns off", () => {
    const { result, setProps } = harness({ ignoreDiacritics: true });
    act(() => result.current.actions.setFilterState([{ columnId: "name", operator: "contains", value: "jose" }]));
    setProps({ ignoreDiacritics: false });
    expect(result.current.viewIndex).toEqual([2]);
  });

  it("keeps the flag when a search changes its options", () => {
    const { result } = harness({ ignoreDiacritics: true });
    act(() => result.current.actions.setSearchText("jose", { wholeCell: true }));
    expect(result.current.viewIndex).toEqual([0, 2]);
  });
});
