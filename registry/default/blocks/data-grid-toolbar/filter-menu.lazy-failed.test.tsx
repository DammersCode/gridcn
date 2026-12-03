import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider, useDataGridFilterState, type ColumnDef, type FilterNode } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridFilterMenu } from "./filter-menu";

// The drag code of the rows never loads, as with a lost connection.
vi.mock("./sortable", () => {
  throw new Error("chunk offline");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "text" }];
const applied: FilterNode[] = [
  { columnId: "name", operator: "contains", value: "a" },
  { columnId: "name", operator: "contains", value: "b" },
];

let latest: readonly FilterNode[] = [];
function FilterProbe() {
  latest = useDataGridFilterState();
  return null;
}

const flush = async () => {
  for (let pass = 0; pass < 10; pass++) await act(async () => {});
};

describe("DataGridFilterMenu when its drag code fails to load", () => {
  it("reports once for two menus, keeps the rows usable, and loads again on the next open", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    render(
      <DataGridProvider data={[]} columns={columns} getRowId={(r) => r.id} defaultFilterState={applied}>
        <DataGridFilterMenu />
        <DataGridFilterMenu />
        <FilterProbe />
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    await flush();
    expect(report).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getAllByRole("button", { name: "Filters" })[0]!);
    await vi.waitFor(() => expect(document.querySelectorAll("[data-grid-filter-row]")).toHaveLength(2));
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove filter" })[0]!);
    await vi.waitFor(() => expect(latest).toHaveLength(1));
    vi.unstubAllGlobals();
  });
});
