import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; email: string; city: string };
const NO_ROWS: Row[] = [];
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 200 },
] as const);

describe("zero rows without a header button", () => {
  it("keeps the root as the tab stop, scrolls it with the arrows, and lets Tab leave it", async () => {
    await render(
      <div>
        <button type="button">before</button>
        <DataGrid data={NO_ROWS} columns={columns} getRowId={(r) => r.id} className="h-[200px] w-[300px]" />
        <button type="button">after</button>
      </div>,
    );
    const grid = page.getByRole("grid").element();
    page.getByRole("button", { name: "before" }).element().focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(grid);
    await userEvent.keyboard("{ArrowRight}");
    await vi.waitFor(() => expect(grid.scrollLeft).toBeGreaterThan(0));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(page.getByRole("button", { name: "after" }).element());
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(grid);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(page.getByRole("button", { name: "before" }).element());
  });

  it("gives the root the tab stop back when the rows of a grid with an active cell go away", async () => {
    const view = (data: Row[]) => (
      <div>
        <button type="button">before</button>
        <DataGrid data={data} columns={columns} getRowId={(r) => r.id} className="h-[200px] w-[300px]" />
      </div>
    );
    const screen = await render(view([{ id: "a", name: "Ada", email: "ada@example.com", city: "London" }]));
    await userEvent.click(page.getByRole("gridcell", { name: "Ada" }));
    await screen.rerender(view(NO_ROWS));
    const grid = page.getByRole("grid").element();
    await expect.element(grid).toHaveAttribute("tabindex", "0");
    page.getByRole("button", { name: "before" }).element().focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(grid);
  });
});
