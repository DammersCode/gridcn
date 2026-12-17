import { page, userEvent } from "vitest/browser";
import { StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import type { ColumnDef } from "../types";
import "@/app/global.css";

type Row = { id: string; name: string; qty: number };
const columns: ColumnDef<Row>[] = [
  { id: "name", accessorKey: "name", header: "Name", width: 160 },
  { id: "qty", accessorKey: "qty", header: "Qty", type: "number", width: 100 },
];
const data: Row[] = [
  { id: "a", name: "Alpha", qty: 1 },
  { id: "b", name: "Beta", qty: 2 },
  { id: "c", name: "Gamma", qty: 3 },
];
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

// Counts measured on 2.2, where the compiler build renders fewer rows: a grid without the new props must not exceed them.
describe("a grid without the spreadsheet editing props", () => {
  it("renders the 2.2 rows, tracks and render counts", async ({ task }) => {
    const ceiling = task.file.projectName?.includes("compiled") ? COMPILED_RENDERS : RENDERS;
    let rowRenders = 0;
    const getRowClassName = (): undefined => {
      rowRenders++;
      return undefined;
    };
    await render(
      <StrictMode>
        <div style={{ height: 300, width: 600 }}>
          <DataGrid data={data} columns={columns} getRowId={(r) => r.id} getRowClassName={getRowClassName} className="h-75 w-150" />
        </div>
      </StrictMode>,
    );
    const grid = page.getByRole("grid");
    await expect.element(grid).toBeInTheDocument();
    await frame();
    const el = grid.element();
    expect(el.getAttribute("aria-rowcount")).toBe("4");
    expect(el.querySelectorAll('[role="row"]').length).toBe(4);
    expect(el.querySelectorAll("[data-spare-row], [data-grid-header-end]").length).toBe(0);
    expect(el.querySelectorAll('[role="columnheader"]').length).toBe(2);
    const mountRenders = rowRenders;
    expect(mountRenders).toBeLessThanOrEqual(ceiling.mount);

    await page.getByRole("gridcell", { name: "Beta" }).click();
    await frame();
    const active = () => el.querySelector('[role="gridcell"][data-active]')?.textContent;
    const editing = () => el.querySelector("[data-editing]");
    await expect.poll(active).toBe("Beta");
    const before = rowRenders;
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(active).toBe("Gamma");
    await userEvent.keyboard("x");
    await expect.poll(editing).not.toBeNull();
    await userEvent.keyboard("{Enter}");
    await expect.poll(editing).toBeNull();
    await expect.poll(active).toBe("x");
    await frame();
    expect(rowRenders - before).toBeLessThanOrEqual(ceiling.keys);
    expect(el.querySelectorAll('[role="row"]').length).toBe(4);
  });

  it("keeps the 2.2 header title markup and the style text of a column pinned to the end", async () => {
    const pinned = columns.map((column) => (column.id === "qty" ? { ...column, pin: "end" as const } : column));
    await render(<DataGrid data={data} columns={pinned} getRowId={(r) => r.id} className="h-75 w-150" />);
    await expect.element(page.getByRole("gridcell", { name: "Beta" })).toBeInTheDocument();
    const title = document.querySelector('[role="columnheader"][data-column-id="name"] span.truncate')!;
    expect(title.getAttributeNames()).toEqual(["class"]);
    const cell = document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="qty"]')!;
    expect(cell.style.insetInlineStart).toBe("calc(var(--grid-scroll-left, 0px) + min(var(--grid-viewport-width), var(--grid-content-width)) - var(--grid-pin-right-1) - var(--grid-track-right-1))");
  });
});

const RENDERS = { mount: 6, keys: 8 };
const COMPILED_RENDERS = { mount: 3, keys: 1 };
