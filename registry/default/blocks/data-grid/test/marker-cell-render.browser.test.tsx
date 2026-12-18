import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import type { ReactNode } from "react";
import { DataGrid, type MarkerCellRenderCtx } from "../data-grid";
import { makeRows } from "./perf-probe.test-helper";
import { frames } from "./frame-wait.test-helper";
import "@/app/global.css";

const wideColumns = Array.from({ length: 60 }, (_, i) => ({
  id: `c${i}`,
  header: `Col ${i}`,
  accessorKey: "name" as const,
  type: "text" as const,
  width: 150,
}));

describe("marker cell renders", () => {
  it("does not re-render marker cells of mounted rows when the column window changes", async () => {
    const renderCounts = new Map<string, number>();
    const renderMarker = ({ rowId }: MarkerCellRenderCtx): ReactNode => {
      renderCounts.set(rowId, (renderCounts.get(rowId) ?? 0) + 1);
      return null;
    };
    await render(
      <div style={{ height: 400, width: 800 }}>
        <DataGrid data={makeRows(200)} columns={wideColumns} getRowId={(r) => r.id} rowMarkers="checkbox" renderMarker={renderMarker} className="h-100 w-200" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const mountedColumns = () => grid.querySelector('[role="row"][data-grid-row-index="0"]')?.querySelectorAll('[role="gridcell"]:not([data-grid-marker-cell])').length ?? 0;
    const firstColumnCount = mountedColumns();
    expect(firstColumnCount).toBeGreaterThan(0);

    const before = new Map(renderCounts);
    let columnWindowChanges = 0;
    for (let step = 1; step <= 12; step++) {
      const lastBefore = grid.querySelector('[role="row"][data-grid-row-index="0"] [role="gridcell"]:last-child')?.getAttribute("aria-colindex");
      grid.scrollLeft = step * 400;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const lastAfter = grid.querySelector('[role="row"][data-grid-row-index="0"] [role="gridcell"]:last-child')?.getAttribute("aria-colindex");
      if (lastBefore !== lastAfter) columnWindowChanges++;
    }
    expect(columnWindowChanges).toBeGreaterThan(3);

    let extraRenders = 0;
    for (const [rowId, count] of before) extraRenders += (renderCounts.get(rowId) ?? 0) - count;
    console.log(`marker-render extraRenders=${extraRenders} rows=${before.size} columnWindowChanges=${columnWindowChanges}`);
    expect(extraRenders).toBe(0);
  });

  it("re-renders at most the clicked row's marker when a cell becomes active under a sort that blocks moves", async () => {
    const renderCounts = new Map<string, number>();
    const renderMarker = ({ rowId }: MarkerCellRenderCtx): ReactNode => {
      renderCounts.set(rowId, (renderCounts.get(rowId) ?? 0) + 1);
      return null;
    };
    await render(
      <div style={{ height: 400, width: 800 }}>
        <DataGrid data={makeRows(200)} columns={wideColumns.slice(0, 3)} getRowId={(r) => r.id} rowMarkers="reorder-checkbox" sortState={[{ columnId: "c0", direction: "desc" }]} renderMarker={renderMarker} className="h-100 w-200" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(document.querySelector('[data-grid-row-index="0"] [data-grid-reorder-handle]')).toHaveAttribute("aria-disabled", "true");
    const before = new Map(renderCounts);

    await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="2"] [role="gridcell"]:not([data-grid-marker-cell])')!);
    await frames(3);

    const rerendered = [...before].filter(([rowId, count]) => (renderCounts.get(rowId) ?? 0) > count);
    expect(before.size).toBeGreaterThan(5);
    expect(rerendered.length).toBeLessThanOrEqual(1);
  });

  it("re-renders at most the clicked row's marker when a cell becomes active on a reorder grid that allows moves", async () => {
    const renderCounts = new Map<string, number>();
    const renderMarker = ({ rowId }: MarkerCellRenderCtx): ReactNode => {
      renderCounts.set(rowId, (renderCounts.get(rowId) ?? 0) + 1);
      return null;
    };
    await render(
      <div style={{ height: 400, width: 800 }}>
        <DataGrid data={makeRows(200)} columns={wideColumns.slice(0, 3)} getRowId={(r) => r.id} rowMarkers="reorder-checkbox" renderMarker={renderMarker} className="h-100 w-200" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(document.querySelector('[data-grid-row-index="0"] [data-grid-reorder-handle]')).not.toHaveAttribute("aria-disabled");
    const before = new Map(renderCounts);

    await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="2"] [role="gridcell"]:not([data-grid-marker-cell])')!);
    await frames(3);

    const rerendered = [...before].filter(([rowId, count]) => (renderCounts.get(rowId) ?? 0) > count);
    expect(before.size).toBeGreaterThan(5);
    expect(rerendered.length).toBeLessThanOrEqual(1);
  });

  it("lets a touch swipe on a disabled drag handle scroll, and keeps the enabled handle for the drag", async () => {
    const grid = (sorted: boolean) => (
      <div style={{ height: 400, width: 800 }}>
        <DataGrid data={makeRows(50)} columns={wideColumns.slice(0, 3)} getRowId={(r) => r.id} rowMarkers="reorder" sortState={sorted ? [{ columnId: "c0", direction: "desc" }] : []} className="h-100 w-200" />
      </div>
    );
    const handle = () => document.querySelector<HTMLElement>('[data-grid-row-index="0"] [data-grid-reorder-handle]')!;
    const screen = await render(grid(false));
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(getComputedStyle(handle()).touchAction).toBe("none");

    await screen.rerender(grid(true));
    await frames(2);
    expect(handle()).toHaveAttribute("aria-disabled", "true");
    expect(getComputedStyle(handle()).touchAction).toBe("auto");
  });
});
