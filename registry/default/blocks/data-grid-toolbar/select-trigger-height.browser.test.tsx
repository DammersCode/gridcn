import type { ComponentProps } from "react";
import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { cn } from "@/lib/utils";
import { DataGridProvider, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridPaginationBar } from "@/registry/default/blocks/data-grid-pagination/pagination-footer";
import { DataGridSortList } from "@/registry/default/blocks/data-grid-sort-list/sort-list";
import { DataGridFilterMenu } from "./filter-menu";
import "@/app/global.css";

// The select primitive of the shadcn new-york-v4 style: its size variant sets a 36px default height.
vi.mock("@/components/ui/select", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/select")>();
  const SelectTrigger = ({ className, ...props }: ComponentProps<typeof actual.SelectTrigger>) => (
    <actual.SelectTrigger {...props} className={cn("data-[size=default]:h-9 data-[size=sm]:h-8", className)} />
  );
  return { ...actual, SelectTrigger };
});

type Row = { id: string; name: string; done: boolean; status: string };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "done", header: "Done", accessorKey: "done", type: "checkbox" },
  { id: "status", header: "Status", accessorKey: "status", type: "select", options: { choices: [{ value: "Open", label: "Open" }, { value: "Closed", label: "Closed" }] } },
];
const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Row ${i}`, done: i % 2 === 0, status: "Open" }));

const triggerHeights = () => [...document.querySelectorAll<HTMLElement>('[data-slot="select-trigger"]')].map((el) => el.offsetHeight);

describe("select triggers with a primitive whose default size is 36px", () => {
  it("keeps every filter menu trigger 32px: column, operator, group join, checkbox and choice values", async () => {
    await render(
      <DataGridProvider
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        defaultFilterState={[
          { columnId: "done", operator: "is", value: "true" },
          { join: "or", filters: [{ columnId: "status", operator: "is", value: "Open" }, { columnId: "name", operator: "contains", value: "a" }] },
        ]}
      >
        <DataGridFilterMenu />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Filters"]')!);
    await expect.poll(() => document.querySelectorAll("[data-grid-filter-row]").length).toBe(3);
    await expect.poll(() => document.querySelector('[aria-label^="Connector"][data-slot="select-trigger"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-slot="select-trigger"][aria-label="Filter value"]').length).toBe(2);
    expect(triggerHeights().every((h) => h === 32), String(triggerHeights())).toBe(true);
  });

  it("keeps the sort list's column and direction triggers 32px", async () => {
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} defaultSortState={[{ columnId: "name", direction: "asc" }]}>
        <DataGridSortList />
      </DataGridProvider>,
    );
    await userEvent.click(document.querySelector<HTMLElement>('button[aria-label="Sorts"]')!);
    await expect.poll(() => document.querySelectorAll('[data-slot="select-trigger"]').length).toBe(2);
    expect(triggerHeights(), String(triggerHeights())).toEqual([32, 32]);
  });

  it("keeps the page size trigger 32px", async () => {
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} pageSize={10}>
        <DataGridPaginationBar />
      </DataGridProvider>,
    );
    await expect.poll(() => document.querySelectorAll('[data-slot="select-trigger"]').length).toBe(1);
    expect(triggerHeights()).toEqual([32]);
  });
});
