import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import type { ColumnDef } from "../types";
import { detailRows } from "../detail-rows";
import { makeRows, type Row } from "../test/perf-probe.test-helper";
import { settle } from "../test/scroll-origin.test-helper";
import "@/app/global.css";

const grid = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const cellAt = (viewRow: number, columnId: string) => grid().querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${viewRow}"] [role="gridcell"][data-column-id="${columnId}"]`)!;
const detailCell = (rowId: string) => document.querySelector(`[data-detail-content="${rowId}"]`)?.closest('[role="row"]')?.querySelector<HTMLElement>(':scope > [role="gridcell"]') ?? null;

async function mount(columns: ColumnDef<Row>[]) {
  const api: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ height: 400, width: 600 }}>
      <DataGrid ref={api} data={makeRows(200)} columns={columns} getRowId={(r) => r.id} detail={detailRows} detailHeight={80} renderDetail={({ rowId }) => <p data-detail-content={rowId}>Detail</p>} className="h-100" aria-label="People" />
    </div>,
  );
  await expect.poll(() => document.querySelector('[role="grid"]')).not.toBeNull();
  await settle();
  return api.current!;
}

describe("Space on the grid", () => {
  it("opens the detail on a read-only toggle cell like Enter, with no page scroll", async () => {
    const api = await mount([
      { id: "name", header: "Name", accessorKey: "name", readOnly: true, width: 200 },
      { id: "email", header: "Email", accessorKey: "email", width: 200 },
    ]);
    await userEvent.click(cellAt(2, "email"));
    await userEvent.keyboard("{ArrowLeft} ");
    await expect.poll(() => detailCell("row-2")).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(detailCell("row-2"));
    expect(grid().scrollTop).toBe(0);
    expect(document.scrollingElement!.scrollTop).toBe(0);
    expect(api.store.getState().editing).toBeNull();
  });

  it("leaves a vetoed Space to the browser, which scrolls the grid", async () => {
    await mount([
      { id: "name", header: "Name", accessorKey: "name", readOnly: true, width: 200, onCellKeyDown: (ctx) => (ctx.event.key === " " ? false : undefined) },
      { id: "email", header: "Email", accessorKey: "email", width: 200 },
    ]);
    await userEvent.click(cellAt(2, "name"));
    await userEvent.keyboard(" ");
    await expect.poll(() => grid().scrollTop).toBeGreaterThan(0);
    expect(detailCell("row-2")).toBeNull();
  });
});
