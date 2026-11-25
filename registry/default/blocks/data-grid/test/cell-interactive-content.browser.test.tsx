import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import type { ColumnDef } from "../types";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { settle } from "./scroll-origin.test-helper";
import "@/app/global.css";

const onButton = vi.fn();

const columns: ColumnDef<Row>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
  {
    id: "action",
    header: "Action",
    accessorKey: "name",
    type: "text",
    width: 160,
    renderCell: ({ rowId }) => (
      <button type="button" data-testid={`button-${rowId}`} onClick={() => onButton(rowId)}>
        Open
      </button>
    ),
  },
  {
    id: "active",
    header: "Active",
    accessorKey: "active",
    type: "checkbox",
    width: 120,
    renderCell: ({ rowId }) => (
      <button type="button" data-testid={`check-button-${rowId}`} onClick={() => onButton(rowId)}>
        Check
      </button>
    ),
  },
  { id: "site", header: "Site", accessorFn: (r) => `https://example.com/${r.id}`, type: "url", width: 160 },
];

async function mount() {
  onButton.mockClear();
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  const rows = makeRows(10);
  await render(
    <div style={{ height: 400, width: 700 }}>
      <DataGrid ref={apiRef} data={rows} columns={columns} getRowId={(r) => r.id} className="h-100" aria-label="People" />
    </div>,
  );
  await expect.poll(() => document.querySelector('[role="grid"]')).not.toBeNull();
  await settle();
  return { api: apiRef.current!, rows };
}

const cellOf = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)!.closest<HTMLElement>('[role="gridcell"]')!;
const button = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;

describe("interactive content in a cell", () => {
  it("gives a renderCell button its click and makes the cell active", async () => {
    await mount();
    const id = "row-2";
    await userEvent.click(button(`button-${id}`));
    expect(onButton).toHaveBeenCalledWith(id);
    await expect.poll(() => cellOf(`button-${id}`).hasAttribute("data-active")).toBe(true);
  });

  it("gives the button its click when the cell is already active", async () => {
    await mount();
    const id = "row-1";
    await userEvent.click(cellOf(`button-${id}`), { position: { x: 150, y: 5 } });
    await expect.poll(() => cellOf(`button-${id}`).hasAttribute("data-active")).toBe(true);
    await userEvent.click(button(`button-${id}`));
    expect(onButton).toHaveBeenCalledTimes(1);
  });

  it("leaves the value of an active checkbox cell alone when its button is clicked", async () => {
    const { api, rows } = await mount();
    const row = rows[3]!;
    await userEvent.click(cellOf(`check-button-${row.id}`), { position: { x: 110, y: 5 } });
    await expect.poll(() => cellOf(`check-button-${row.id}`).hasAttribute("data-active")).toBe(true);
    await userEvent.click(button(`check-button-${row.id}`));
    expect(onButton).toHaveBeenCalledWith(row.id);
    expect((api.store.getState().data as Row[]).find((r) => r.id === row.id)?.active).toBe(row.active);
  });

  it("opens no editor on a double-click of the button", async () => {
    const { api, rows } = await mount();
    await userEvent.dblClick(button(`button-${rows[4]!.id}`));
    expect(onButton).toHaveBeenCalledTimes(2);
    expect(api.store.getState().editing).toBeNull();
  });

  it("keeps a plain click on the url link a cell press", async () => {
    await mount();
    const link = document.querySelectorAll<HTMLAnchorElement>('[data-column-id="site"] a')[5]!;
    const reached = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener("click", reached);
    await userEvent.click(link);
    expect(reached).not.toHaveBeenCalled();
    expect(link.closest('[role="gridcell"]')!.hasAttribute("data-active")).toBe(true);
  });
});
