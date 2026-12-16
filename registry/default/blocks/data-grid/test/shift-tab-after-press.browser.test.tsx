import { page, userEvent } from "vitest/browser";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; site: string };
const rows: Row[] = [0, 1, 2].map((i) => ({ id: `r${i}`, name: `Person ${i}`, site: `https://example.com/${i}` }));
const columns = defineColumns<Row>()([
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 100 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
  { id: "site", header: "Site", accessorKey: "site", type: "url", width: 220 },
]);

const cellOf = (columnId: string, row = 0) => document.querySelectorAll<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)[row]!;

async function renderAfterField(onDataChange?: () => void) {
  const focusSpy = vi.fn();
  const blurSpy = vi.fn();
  await render(
    <div onFocus={focusSpy} onBlur={blurSpy}>
      <input aria-label="before" />
      <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[300px]" onDataChange={onDataChange} />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  return { before: page.getByRole("textbox", { name: "before" }).element(), focusSpy, blurSpy };
}

it.for([
  ["a cell the user clicked", "name", false],
  ["the active cell clicked again from a field outside", "name", true],
  ["a url cell whose link the user clicked", "site", false],
] as const)("Shift+Tab leaves %s for the text field before the grid", async ([, columnId, again]) => {
  const { before } = await renderAfterField();
  const press = () => (columnId === "site" ? cellOf(columnId).querySelector("a")! : cellOf(columnId));
  await userEvent.click(press());
  if (again) {
    before.focus();
    await userEvent.click(press());
  }
  await expect.poll(() => document.activeElement).toBe(cellOf(columnId));
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  expect(document.activeElement).toBe(before);
});

it.for([false, true])("a press on a cell keeps the browser's mousedown default (Ctrl held: %s)", async (ctrl) => {
  await renderAfterField();
  const prevented: boolean[] = [];
  const record = (event: MouseEvent) => prevented.push(event.defaultPrevented);
  document.addEventListener("mousedown", record);
  try {
    await userEvent.click(cellOf("name", 1), ctrl ? { modifiers: ["Control"] } : undefined);
    expect(prevented).toEqual([false]);
  } finally {
    document.removeEventListener("mousedown", record);
  }
});

it("moving the focus from cell to cell by a press shows one leave and one enter to a listener around the grid", async () => {
  const { focusSpy, blurSpy } = await renderAfterField();
  await userEvent.click(cellOf("name", 0));
  await expect.poll(() => document.activeElement).toBe(cellOf("name", 0));
  focusSpy.mockClear();
  blurSpy.mockClear();
  await userEvent.click(cellOf("name", 1));
  await expect.poll(() => document.activeElement).toBe(cellOf("name", 1));
  // a focus re-seat would land in the next frames
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  expect(blurSpy).toHaveBeenCalledTimes(1);
  expect(focusSpy).toHaveBeenCalledTimes(1);
});

it("a press on another cell during an edit commits the edit once", async () => {
  const onDataChange = vi.fn();
  await renderAfterField(onDataChange);
  await userEvent.dblClick(cellOf("name", 0));
  await userEvent.keyboard("{Control>}a{/Control}Edited");
  await userEvent.click(cellOf("name", 1));
  await expect.poll(() => cellOf("name", 0).textContent).toBe("Edited");
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  expect(onDataChange).toHaveBeenCalledTimes(1);
});

it("a press on a focusable element of a cell's own content focuses that element, not the cell", async () => {
  const withWidget = defineColumns<Row>()([
    { id: "widget", header: "Widget", accessorKey: "name", width: 160, renderCell: () => <div tabIndex={0} data-testid="widget">widget</div> },
  ]);
  await render(<DataGrid data={rows} columns={withWidget} getRowId={(r) => r.id} className="h-[300px]" />);
  const widget = document.querySelector<HTMLElement>('[data-testid="widget"]')!;
  await userEvent.click(widget);
  await expect.poll(() => document.activeElement).toBe(widget);
});

it("draggable content in a cell still starts a native drag", async () => {
  const withDrag = defineColumns<Row>()([
    { id: "drag", header: "Drag", accessorKey: "name", width: 160, renderCell: () => <span draggable data-testid="drag">drag me</span> },
    { id: "name", header: "Name", accessorKey: "name", width: 160 },
  ]);
  await render(<DataGrid data={rows} columns={withDrag} getRowId={(r) => r.id} className="h-[300px]" />);
  const onDragStart = vi.fn();
  document.addEventListener("dragstart", onDragStart);
  try {
    await userEvent.dragAndDrop(document.querySelector<HTMLElement>('[data-testid="drag"]')!, cellOf("name", 2));
    expect(onDragStart).toHaveBeenCalled();
  } finally {
    document.removeEventListener("dragstart", onDragStart);
  }
});
