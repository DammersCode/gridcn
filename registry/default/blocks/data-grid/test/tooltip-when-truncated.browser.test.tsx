import { userEvent } from "vitest/browser";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; city: string };

const columns = defineColumns<Row>()([
  { id: "name", header: "Customer full legal name", accessorKey: "name", width: 90 },
  { id: "city", header: "City", accessorKey: "city", width: 160 },
] as const);

const rows: Row[] = [{ id: "r0", name: "Bartholomew Montgomery-Smythe", city: "Bonn" }];

const textOf = (selector: string) => document.querySelector<HTMLElement>(`${selector} .truncate`)!;

it.each([
  { place: "a cut-off cell", selector: '[role="gridcell"][data-column-id="name"]', title: "Bartholomew Montgomery-Smythe" },
  { place: "a cut-off header", selector: '[role="columnheader"][data-column-id="name"]', title: "Customer full legal name" },
  { place: "a cell that fits", selector: '[role="gridcell"][data-column-id="city"]', title: null },
])("tooltipWhenTruncated titles $place with its full text", async ({ selector, title }) => {
  const screen = await render(<DataGrid data={rows} columns={columns} getRowId={(r) => r.id} tooltipWhenTruncated className="h-[200px] w-[400px]" />);
  await userEvent.hover(textOf(selector));
  expect(textOf(selector).getAttribute("title")).toBe(title);
  await screen.unmount();
});

it("follows a text change under a resting pointer on the next move", async () => {
  const props = { columns, getRowId: (r: Row) => r.id, tooltipWhenTruncated: true, className: "h-[200px] w-[400px]" } as const;
  const screen = await render(<DataGrid data={rows} {...props} />);
  const cell = '[role="gridcell"][data-column-id="name"]';
  await userEvent.hover(textOf(cell));
  await screen.rerender(<DataGrid data={[{ ...rows[0]!, name: "Wilhelmina Featherstonehaugh" }]} {...props} />);
  textOf(cell).dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
  expect(textOf(cell).getAttribute("title")).toBe("Wilhelmina Featherstonehaugh");
  await screen.unmount();
});

it("takes back its titles when tooltipWhenTruncated turns off", async () => {
  const props = { data: rows, columns, getRowId: (r: Row) => r.id, className: "h-[200px] w-[400px]" } as const;
  const screen = await render(<DataGrid {...props} tooltipWhenTruncated />);
  const cell = '[role="gridcell"][data-column-id="name"]';
  await userEvent.hover(textOf(cell));
  expect(textOf(cell).hasAttribute("title")).toBe(true);
  await screen.rerender(<DataGrid {...props} />);
  expect(textOf(cell).hasAttribute("title")).toBe(false);
  await screen.unmount();
});

it("adds no title without tooltipWhenTruncated", async () => {
  const screen = await render(<DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[200px] w-[400px]" />);
  const cell = '[role="gridcell"][data-column-id="name"]';
  await userEvent.hover(textOf(cell));
  expect(textOf(cell).hasAttribute("title")).toBe(false);
  await screen.unmount();
});
