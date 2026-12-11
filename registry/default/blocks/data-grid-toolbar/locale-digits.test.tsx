import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DataGridProvider, DataGridSortIndicator, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { buildDefaultLabels } from "@/registry/default/blocks/data-grid/label-defaults";
import { DataGridSortList } from "../data-grid-sort-list/data-grid-sort-list";
import { DataGridFilterMenu } from "./data-grid-toolbar";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([
  { id: "id", header: "Id", accessorKey: "id", type: "text" },
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
] as const);
const sorts = [{ columnId: "id", direction: "asc" as const }, { columnId: "name", direction: "desc" as const }];

describe("standalone numbers in the grid locale", () => {
  it("writes the filter and sort badges and the sort priority in the digits of the grid locale", () => {
    const { container } = render(
      <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(r) => r.id} locale="ar-EG" defaultSortState={sorts} defaultFilterState={[{ columnId: "name", operator: "contains", value: "a" }]}>
        <DataGridFilterMenu />
        <DataGridSortList />
        <DataGridSortIndicator columnId="name" />
      </DataGridProvider>,
    );
    expect(container.querySelector("[data-grid-filter-count]")?.textContent).toBe("١");
    expect(container.querySelector("[data-grid-sort-count]")?.textContent).toBe("٢");
    expect(container.querySelector("[data-grid-sort-indicator]")?.textContent).toBe("٢");
  });

  it("writes a row number without group separators, so English output keeps its digits", () => {
    expect(buildDefaultLabels("en-US").grid.number(12345)).toBe("12345");
    expect(buildDefaultLabels("ar-EG").grid.number(12)).toBe("١٢");
  });
});
