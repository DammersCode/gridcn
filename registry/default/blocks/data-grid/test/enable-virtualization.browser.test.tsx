import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows, type ServerRowsRequest } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { frames } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import "@/app/global.css";

type Row = { id: string; [key: string]: string };

const columnIds = Array.from({ length: 30 }, (_, i) => `c${i}`);
const columns = defineColumns<Row>()(columnIds.map((id) => ({ id, header: id.toUpperCase(), accessorKey: id, width: 100 })));
const rowsOf = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, ...Object.fromEntries(columnIds.map((id) => [id, `INV-${i}-${id}`])) }));

const dataRows = () => document.querySelectorAll('[role="row"][data-grid-row-index]');
const headerCells = () => document.querySelectorAll('[role="columnheader"][data-column-id]');
const cellOf = (rowIndex: number, columnId: string) => document.querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${rowIndex}"] [role="gridcell"][data-column-id="${columnId}"]`);

// 12,000 unvirtualized cells: WebKit in a parallel run needs more than the default 15 s
it("renders every row and column of a bounded grid with enableVirtualization={false}", { timeout: 60_000 }, async () => {
  await render(<DataGrid aria-label="Invoices" data={rowsOf(400)} columns={columns} getRowId={(r) => r.id} enableVirtualization={false} className="h-[300px] w-[600px]" />);
  await expect.poll(() => dataRows().length).toBe(400);
  expect(headerCells().length).toBe(30);
  expect(cellOf(399, "c29")?.textContent).toBe("INV-399-c29");
});

it("keeps the window by default", async () => {
  await render(<DataGrid aria-label="Invoices" data={rowsOf(400)} columns={columns} getRowId={(r) => r.id} className="h-[300px] w-[600px]" />);
  await expect.poll(() => dataRows().length).toBeGreaterThan(0);
  await frames(2);
  expect(dataRows().length).toBeLessThan(400);
  expect(headerCells().length).toBeLessThan(30);
});

it("scrolls the grid, not its clipped viewport, to a far row that the browser brings into view", { timeout: 60_000 }, async () => {
  await render(<DataGrid aria-label="Invoices" data={rowsOf(400)} columns={columns} getRowId={(r) => r.id} enableVirtualization={false} className="h-[300px] w-[600px]" />);
  await expect.poll(() => cellOf(390, "c0")).not.toBeNull();
  const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
  cellOf(390, "c0")!.scrollIntoView({ block: "center" });
  await frames(3);
  let viewport = document.querySelector<HTMLElement>("[data-grid-rows-canvas]");
  while (viewport && getComputedStyle(viewport).position !== "sticky") viewport = viewport.parentElement;
  expect(viewport!.scrollTop).toBe(0);
  expect(grid.scrollTop).toBeGreaterThan(0);
  const cell = cellOf(390, "c0")!.getBoundingClientRect();
  const box = grid.getBoundingClientRect();
  expect(cell.top).toBeGreaterThanOrEqual(box.top);
  expect(cell.bottom).toBeLessThanOrEqual(box.bottom);
});

it("scrolls a right-to-left grid toward its inline end to a far column, with the header above the cell", async () => {
  await render(<DataGrid aria-label="Invoices" data={rowsOf(50)} columns={columns} getRowId={(r) => r.id} direction="rtl" enableVirtualization={false} className="h-[300px] w-[600px]" />);
  await expect.poll(() => cellOf(5, "c28")).not.toBeNull();
  const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
  cellOf(5, "c28")!.scrollIntoView({ block: "nearest", inline: "center" });
  await frames(3);
  expect(grid.scrollLeft).toBeLessThan(0);
  const cell = cellOf(5, "c28")!.getBoundingClientRect();
  const head = document.querySelector('[role="columnheader"][data-column-id="c28"]')!.getBoundingClientRect();
  const box = grid.getBoundingClientRect();
  expect(cell.left).toBeGreaterThanOrEqual(box.left);
  expect(cell.right).toBeLessThanOrEqual(box.right);
  expect(Math.abs(head.left - cell.left)).toBeLessThan(1);
});

it("gives each row past the 488th its own height under getRowHeight", async () => {
  const heightOf = (i: number) => 24 + (i % 3) * 8;
  await render(<DataGrid aria-label="Invoices" data={rowsOf(600)} columns={columns.slice(0, 2)} getRowId={(r) => r.id} getRowHeight={(_row, i) => heightOf(i)} enableVirtualization={false} className="h-[300px] w-[600px]" />);
  await expect.poll(() => cellOf(551, "c0")).not.toBeNull();
  expect(cellOf(550, "c0")!.getBoundingClientRect().height).toBe(heightOf(550));
  expect(cellOf(551, "c0")!.getBoundingClientRect().height).toBe(heightOf(551));
});

it("fetches only the rows in view from a server source in scroll mode", async () => {
  const all = rowsOf(2000);
  const requests: ServerRowsRequest<number>[] = [];
  function Grid() {
    const server = useDataGridServerRows<Row, number>({
      mode: "scroll",
      loadDelayMs: 0,
      blockSize: 50,
      getRowId: (r) => r.id,
      fetchRows: async (request) => {
        requests.push(request);
        return { rows: all.slice(request.start, request.end), totalRowCount: all.length };
      },
    });
    return (
      <DataGridProvider {...server.gridProps} columns={columns.slice(0, 2)}>
        <DataGridRoot aria-label="Invoices" enableVirtualization={false} className="h-[300px] w-[600px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  await render(<Grid />);
  await expect.poll(() => cellOf(0, "c0")?.textContent).toBe("INV-0-c0");
  await frames(5);
  expect(Math.max(...requests.map((request) => request.end))).toBeLessThanOrEqual(200);
});
