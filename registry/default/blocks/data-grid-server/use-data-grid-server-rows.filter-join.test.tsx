import { act, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, defineColumns, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridServerRows, type ServerRowsAnswer, type UseDataGridServerRowsResult, type UseDataGridServerRowsScrollResult } from "./data-grid-server";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text" }] as const);
const customColumns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", filter: { operators: [{ id: "inRegion", label: "In region" }, { id: "isStaff", label: "Is staff", input: "none" }, { id: "near", label: "Near", requiresValue: false }] } },
] as const);
const matchCaseColumns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", filter: { matchCase: true, operators: [{ id: "near", label: "Near", requiresValue: false }] } },
] as const);
const rows = Array.from({ length: 20 }, (_, i): Row => ({ id: `r${i}`, name: `Person ${i}` }));
const filters = [
  { columnId: "name", operator: "contains", value: "1" },
  { columnId: "name", operator: "contains", value: "2" },
];

afterEach(() => vi.restoreAllMocks());

function mount(mode: "pages" | "scroll", hookOptions: { defaultSpec?: Partial<ServerSpec>; onSpecChange?: (spec: ServerSpec) => void; controlled?: ServerSpec } = {}, cols: typeof columns | typeof customColumns | typeof matchCaseColumns = columns) {
  const specs: ServerSpec[] = [];
  let server!: UseDataGridServerRowsResult<Row> | UseDataGridServerRowsScrollResult<Row>;
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    store = useDataGridStoreApi() as unknown as StoreApi<DataGridStoreState>;
    return null;
  }
  function Harness() {
    const [controlled, setControlled] = useState(hookOptions.controlled);
    const own = controlled ? { spec: controlled, onSpecChange: (next: ServerSpec) => (hookOptions.onSpecChange?.(next), setControlled(next)) } : hookOptions;
    const answer = async ({ spec, start, end }: { spec: ServerSpec; start: number; end: number }): Promise<ServerRowsAnswer<Row>> => {
      specs.push(spec);
      return { rows: rows.slice(start, end), totalRowCount: rows.length };
    };
    server =
      mode === "pages"
        ? useDataGridServerRows<Row>({ getRowId: (r) => r.id, fetchRows: answer, defaultPageSize: 10, pageSizeOptions: [10], ...own })
        : useDataGridServerRows<Row, number>({ mode: "scroll", loadDelayMs: 0, blockSize: 10, overscan: 0, getRowId: (r) => r.id, fetchRows: answer, ...own });
    return (
      <DataGridProvider {...server.gridProps} columns={cols}>
        <DataGridRoot aria-label="People">
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  return { specs, state: () => store.getState(), gridProps: () => server.gridProps as { filterJoin: string } };
}

describe.each(["pages", "scroll"] as const)("the root filter join, %s mode", (mode) => {
  it("reads and from a spec without filterJoin", async () => {
    const t = mount(mode, { defaultSpec: { filters } });
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(0));
    expect(t.gridProps().filterJoin).toBe("and");
    expect("filterJoin" in t.specs[0]!).toBe(false);
  });

  it("seeds or from defaultSpec and sends it with the request", async () => {
    const t = mount(mode, { defaultSpec: { filters, filterJoin: "or" } });
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(0));
    expect(t.gridProps().filterJoin).toBe("or");
    expect(t.state().filterJoin).toBe("or");
    expect(t.specs[0]!.filterJoin).toBe("or");
  });

  it("fetches again with the changed join, reports it through onSpecChange, and drops it for and", async () => {
    const onSpecChange = vi.fn();
    const t = mount(mode, { defaultSpec: { filters }, onSpecChange });
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(0));
    const before = t.specs.length;
    act(() => t.state().actions.setFilterJoin("or"));
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(before));
    expect(t.specs.at(-1)!.filterJoin).toBe("or");
    expect(onSpecChange.mock.lastCall![0].filterJoin).toBe("or");
    act(() => t.state().actions.setFilterJoin("and"));
    await waitFor(() => expect("filterJoin" in onSpecChange.mock.lastCall![0]).toBe(false));
  });
});

describe.each(["pages", "scroll"] as const)("a blank filter row, %s mode", (mode) => {
  it("stays in the grid's filters but never reaches fetchRows", async () => {
    const blank = { columnId: "name", operator: "gt", value: "" };
    const t = mount(mode, { defaultSpec: { filters: [filters[0]!, { join: "or", filters: [blank] }, blank] } });
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(0));
    expect(t.specs.at(-1)!.filters).toEqual([filters[0]]);
    expect(t.state().filterState).toHaveLength(3);
  });
});

describe.each(["pages", "scroll"] as const)("a custom filter row without a value, %s mode", (mode) => {
  it("fetches nothing until it has a value, unless its operator takes none", async () => {
    const t = mount(mode, {}, customColumns);
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(0));
    const before = t.specs.length;
    act(() => t.state().actions.setFilterState([{ columnId: "name", operator: "inRegion", value: "" }]));
    act(() => t.state().actions.setFilterState([{ columnId: "name", operator: "isStaff", value: "" }]));
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(before));
    expect(t.specs.slice(before).map((spec) => spec.filters)).toEqual([[expect.objectContaining({ operator: "isStaff", requiresValue: false })]]);
  });
});

describe.each([
  ["pages", "", customColumns],
  ["scroll", "", customColumns],
  ["pages", " with matchCase", matchCaseColumns],
  ["scroll", " with matchCase", matchCaseColumns],
] as const)("a seeded filter whose operator needs no value, %s mode%s", (mode, _case, cols) => {
  const near = { columnId: "name", operator: "near", value: "" };
  it.each([
    ["defaultSpec", { defaultSpec: { filters: [near] } }],
    ["a controlled spec", { controlled: { sorts: [], filters: [near], searchText: "" } }],
  ] as const)("reaches every fetchRows request from %s, as the grid counts it, without a spec change", async (_name, options) => {
    const onSpecChange = vi.fn();
    const t = mount(mode, { ...options, onSpecChange }, cols);
    await waitFor(() => expect(t.specs.length).toBeGreaterThan(0));
    expect(t.state().filterState).toEqual([expect.objectContaining({ operator: "near", requiresValue: false })]);
    expect(t.specs.map((spec) => spec.filters)).toEqual(t.specs.map(() => [expect.objectContaining({ operator: "near", value: "", requiresValue: false })]));
    expect(onSpecChange).not.toHaveBeenCalled();
  });
});
