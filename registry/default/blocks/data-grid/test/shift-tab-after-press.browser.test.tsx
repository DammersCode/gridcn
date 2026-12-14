import { page, userEvent } from "vitest/browser";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; name: string };
const rows: Row[] = [0, 1, 2].map((i) => ({ id: `r${i}`, name: `Person ${i}` }));
const columns = defineColumns<Row>()([
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 100 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
]);

it.for([
  ["a cell the user clicked", false],
  ["the active cell clicked again from a field outside", true],
] as const)("Shift+Tab leaves %s for the text field before the grid", async ([, again]) => {
  await render(
    <div>
      <input aria-label="before" />
      <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[300px]" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  const before = page.getByRole("textbox", { name: "before" }).element();
  const cell = () => document.querySelectorAll<HTMLElement>('[role="gridcell"]')[1]!;
  await userEvent.click(cell());
  if (again) {
    before.focus();
    await userEvent.click(cell());
  }
  expect(document.activeElement).toBe(cell());
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  expect(document.activeElement).toBe(before);
});

it("a press on a focusable element of a cell's own content focuses that element, not the cell", async () => {
  const withWidget = defineColumns<Row>()([
    { id: "widget", header: "Widget", accessorKey: "name", width: 160, renderCell: () => <div tabIndex={0} data-testid="widget">widget</div> },
  ]);
  await render(<DataGrid data={rows} columns={withWidget} getRowId={(r) => r.id} className="h-[300px]" />);
  const widget = document.querySelector<HTMLElement>('[data-testid="widget"]')!;
  await userEvent.click(widget);
  expect(document.activeElement).toBe(widget);
});
