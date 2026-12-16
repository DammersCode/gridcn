import { page } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import "@/app/global.css";

type Sale = { id: string; customer: string; region: string; make: string; price: number; discount: number; extra: string };

const data: Sale[] = Array.from({ length: 12 }, (_, i) => ({
  id: `s${i}`,
  customer: `Customer ${i}`,
  region: i % 2 === 0 ? "Region North With A Long Name" : "Region South With A Long Name",
  make: `Make ${i % 3}`,
  price: 1000 + i,
  discount: i,
  extra: `Extra ${i}`,
}));

async function renderGrid(opts: { direction?: "ltr" | "rtl"; pinFirst?: boolean; width?: number } = {}) {
  await page.viewport(1280, 800);
  const columns = defineColumns<Sale>()([
    { id: "region", header: "Region", accessorKey: "region", type: "text", width: opts.width ?? 40, ...(opts.pinFirst ? { pin: "start" as const } : {}) },
    { id: "make", header: "Make", accessorKey: "make", type: "text", width: opts.width ?? 40 },
    { id: "price", header: "Price", accessorKey: "price", type: "number", width: 120, aggregate: "sum" },
    { id: "discount", header: "Discount", accessorKey: "discount", type: "number", width: 120, aggregate: "avg" },
    { id: "extra", header: "Extra", accessorKey: "extra", type: "text", width: 900 },
  ] as const);
  await render(
    <div dir={opts.direction} style={{ width: 500 }}>
      <DataGrid data={data} columns={columns} getRowId={(r) => r.id} groupBy={["region"]} direction={opts.direction} className="h-[400px]" aria-label="Sales" />
    </div>,
  );
  await vi.waitFor(() => expect(groupRows().length).toBeGreaterThan(1));
  return document.querySelector<HTMLElement>('[role="treegrid"]')!;
}

const groupRows = () => [...document.querySelectorAll<HTMLElement>('[role="row"][data-grid-group-row]')];
const labelCell = () => groupRows()[0]!.querySelector<HTMLElement>('[role="gridcell"]:not([data-grid-marker-cell])')!;
const labelText = () => labelCell().querySelector<HTMLElement>("[data-grid-group-label]")!;
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function expectInsideCell() {
  const cell = labelCell().getBoundingClientRect();
  const text = labelText().getBoundingClientRect();
  expect(text.left).toBeGreaterThanOrEqual(cell.left - 0.5);
  expect(text.right).toBeLessThanOrEqual(cell.right + 0.5);
}

describe("the label of a group row stays inside its own cells", () => {
  it.each([
    ["ltr", {}],
    ["rtl", { direction: "rtl" as const }],
  ])("does not paint past the label cell when the label is wider than the cell, %s", async (_, opts) => {
    await renderGrid(opts);
    expect(labelCell().getAttribute("aria-colspan")).toBe("2");
    expectInsideCell();
  });

  it.each([
    ["ltr", {}, 1],
    ["rtl", { direction: "rtl" as const }, -1],
  ])("does not follow the scroll past the label cell, %s", async (_, opts, sign) => {
    const grid = await renderGrid(opts);
    grid.scrollLeft = 600 * sign;
    grid.dispatchEvent(new Event("scroll"));
    await frames();
    expectInsideCell();
  });

  it("keeps the label at the start edge of the view while enough of its cells is in view", async () => {
    const grid = await renderGrid({ width: 160 });
    grid.scrollLeft = 30;
    grid.dispatchEvent(new Event("scroll"));
    await frames();
    expectInsideCell();
    expect(labelText().getBoundingClientRect().left).toBeGreaterThanOrEqual(grid.getBoundingClientRect().left - 0.5);
  });
});
