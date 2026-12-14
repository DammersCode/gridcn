import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider, type ColumnDef, type CustomFilterOperator, type FilterNode } from "../data-grid";
import { serverSpecOf, useDataGridSelector } from "../data-grid-sdk";

type Row = { id: string; city: string; rank: string };

const data: Row[] = [
  { id: "1", city: "Berlin", rank: "low" },
  { id: "2", city: "Tokyo", rank: "high" },
  { id: "3", city: "Paris", rank: "mid" },
];
const regions: Record<string, string> = { Berlin: "eu", Paris: "eu", Tokyo: "asia" };
const inRegion: CustomFilterOperator = { id: "inRegion", label: "in region", match: (text, filter) => regions[text] === filter.value };
const ranks = ["low", "mid", "high"];

const columns = (operator: CustomFilterOperator = inRegion): ColumnDef<Row, unknown>[] => [
  { id: "city", header: "City", accessorKey: "city", filter: { operators: ["contains", operator] } },
  { id: "rank", header: "Rank", accessorKey: "rank", filter: { operators: ["gt"], compare: (a, b) => ranks.indexOf(a) - ranks.indexOf(b) } },
];

afterEach(cleanup);

function viewOf(filterState: FilterNode[], props: { filterMode?: "client" | "server"; cols?: ColumnDef<Row, unknown>[] } = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataGridProvider data={data} columns={props.cols ?? columns()} getRowId={(row: Row) => row.id} filterMode={props.filterMode} filterState={filterState}>
      {children}
    </DataGridProvider>
  );
  return renderHook(() => useDataGridSelector((s) => s.viewIndex), { wrapper }).result.current;
}

describe("custom filter operators in the view", () => {
  it("filters local rows through the column's registered matcher", () => {
    expect(viewOf([{ columnId: "city", operator: "inRegion", value: "eu" }])).toEqual([0, 2]);
  });

  it("orders gt through the column's filter.compare", () => {
    expect(viewOf([{ columnId: "rank", operator: "gt", value: "low" }])).toEqual([1, 2]);
  });

  it("never evaluates the matcher with filterMode=server", () => {
    const match = vi.fn(() => false);
    const view = viewOf([{ columnId: "city", operator: "inRegion", value: "eu" }], { filterMode: "server", cols: columns({ id: "inRegion", label: "in region", match }) });
    expect(view).toEqual([0, 1, 2]);
    expect(match).not.toHaveBeenCalled();
  });

  it("keeps every row for an operator without a matcher", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = viewOf([{ columnId: "city", operator: "inRegion", value: "eu" }], { cols: columns({ id: "inRegion", label: "in region" }) });
    expect(view).toEqual([0, 1, 2]);
    vi.restoreAllMocks();
  });
  it("passes the column options to the operator matcher", () => {
    const seen: unknown[] = [];
    const match = (_text: string, _filter: unknown, options?: unknown) => (seen.push(options), true);
    const cols: ColumnDef<Row, unknown>[] = [{ id: "city", header: "City", accessorKey: "city", options: { region: "eu" }, filter: { operators: [{ id: "inRegion", label: "in region", match }] } }];
    viewOf([{ columnId: "city", operator: "inRegion", value: "eu" }], { cols });
    expect(seen[0]).toEqual({ region: "eu" });
  });
});

describe("a custom filter without a value", () => {
  const stateOf = (filterState: FilterNode[], operator: CustomFilterOperator, filterMode: "client" | "server" = "client") => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={data} columns={columns(operator)} getRowId={(row: Row) => row.id} filterMode={filterMode} filterState={filterState}>
        {children}
      </DataGridProvider>
    );
    return renderHook(() => useDataGridSelector((s) => s), { wrapper }).result.current;
  };

  it.each([
    ["single", undefined, ""],
    ["range", "range", ["", ""]],
    ["list", "list", []],
  ] as const)("waits for a %s value: no match call, every row, no spec filter", (_name, input, value) => {
    const match = vi.fn(() => false);
    const operator: CustomFilterOperator = { id: "inRegion", label: "in region", input, match };
    const filters: FilterNode[] = [{ columnId: "city", operator: "inRegion", value: [...value] }];
    expect(stateOf(filters, operator).viewIndex).toEqual([0, 1, 2]);
    expect(match).not.toHaveBeenCalled();
    expect(serverSpecOf(stateOf(filters, operator, "server")).filters).toEqual([]);
  });

  it("waits for a filter with no value at all, as MUI and TanStack ignore it", () => {
    const match = vi.fn(() => false);
    const operator: CustomFilterOperator = { id: "inRegion", label: "in region", match };
    const filters: FilterNode[] = [{ columnId: "city", operator: "inRegion" }];
    expect(stateOf(filters, operator).viewIndex).toEqual([0, 1, 2]);
    expect(match).not.toHaveBeenCalled();
    expect(serverSpecOf(stateOf(filters, operator, "server")).filters).toEqual([]);
  });

  it.each([
    ["requiresValue: false", { requiresValue: false }],
    ['input: "none"', { input: "none" }],
  ] as const)("filters with a blank value under %s", (_name, declared) => {
    const match = vi.fn((text: string) => text === "Tokyo");
    const operator: CustomFilterOperator = { id: "inRegion", label: "in region", match, ...declared };
    const filters: FilterNode[] = [{ columnId: "city", operator: "inRegion", value: "" }];
    expect(stateOf(filters, operator).viewIndex).toEqual([1]);
    expect(match).toHaveBeenCalledWith("Tokyo", expect.objectContaining({ value: "" }), undefined);
    expect(serverSpecOf(stateOf(filters, operator, "server")).filters).toEqual([{ columnId: "city", operator: "inRegion", value: "", requiresValue: false, filterId: expect.any(String) }]);
  });
});
