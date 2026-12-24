import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { planSetFilter } from "./apply-set-filter";
import { DataGridHeaderFilter } from "./data-grid-toolbar";

vi.mock("./apply-set-filter", async (importOriginal) => {
  const original = await importOriginal<typeof import("./apply-set-filter")>();
  return { ...original, planSetFilter: vi.fn(original.planSetFilter) };
});

afterEach(cleanup);

type Row = { id: string; city: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "city", header: "City", accessorKey: "city" }];
const rows: Row[] = ["Berlin", "Oslo", "Rome"].map((city) => ({ id: city, city }));

describe("the header filter plan", () => {
  it("is not planned again while the user types a search, and follows each toggle", async () => {
    const { container } = render(
      <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id}>
        <DataGridRoot renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    fireEvent.click(container.querySelector("[data-grid-header-filter-trigger]")!);
    const search = await waitFor(() => screen.getByRole("textbox"));
    const planned = vi.mocked(planSetFilter);
    planned.mockClear();
    for (const value of ["o", "os", "osl"]) fireEvent.change(search, { target: { value } });
    expect(search).toHaveProperty("value", "osl");
    expect(planned).not.toHaveBeenCalled();

    const selectAll = screen.getByRole("checkbox");
    const applyButton = screen.getByRole("button", { name: "Apply" });
    fireEvent.change(search, { target: { value: "" } });
    act(() => selectAll.click());
    expect(planned).toHaveBeenCalled();
    expect(applyButton).toHaveProperty("disabled", true);
    act(() => selectAll.click());
    expect(applyButton).toHaveProperty("disabled", false);
  });
});
