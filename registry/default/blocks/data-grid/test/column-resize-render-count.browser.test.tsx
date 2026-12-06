import { trackRenders } from "./render-counter.test-helper";
import { page } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import "@/app/global.css";

type Row = { id: string } & Record<string, string>;

const COLUMN_COUNT = 20;
const columns = Array.from({ length: COLUMN_COUNT }, (_, c) => ({ id: `c${c}`, header: `C${c}`, accessorKey: `c${c}`, width: 90, ...(c === 0 ? { pin: "start" as const } : {}) }));
const data: Row[] = Array.from({ length: 200 }, (_, r) => {
  const row: Row = { id: `r${r}` };
  for (let c = 0; c < COLUMN_COUNT; c++) row[`c${c}`] = `${r}-${c}`;
  return row;
});
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

describe("renders during a column resize drag", () => {
  it("re-renders no cell and each row at most once per drag, and commits the layout once on pointerup", async () => {
    const tracker = trackRenders();
    const rowRenders = new Map<number, number>();
    const getRowClassName = ({ viewRowIndex }: { viewRowIndex: number }): undefined => {
      rowRenders.set(viewRowIndex, (rowRenders.get(viewRowIndex) ?? 0) + 1);
      return undefined;
    };
    const onColumnLayoutChange = vi.fn();
    await render(
      <div style={{ height: 500, width: 1000 }}>
        <DataGrid data={data} columns={columns} getRowId={(r) => r.id} getRowClassName={getRowClassName} onColumnLayoutChange={onColumnLayoutChange} className="h-125 w-250" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await frame();
    const header = document.querySelectorAll<HTMLElement>('[role="columnheader"]')[3]!;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const { left, top } = handle.getBoundingClientRect();
    const before = header.getBoundingClientRect().width;

    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: left, clientY: top }));
    await frame();
    tracker.reset();
    rowRenders.clear();
    for (let step = 1; step <= 10; step++) {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: left + step * 6, clientY: top }));
      await frame();
    }
    const cellRenders = tracker.count("DataGridCellImpl");
    const rendersPerRow = Math.max(0, ...rowRenders.values());
    expect(header.getBoundingClientRect().width).toBeGreaterThan(before + 40);
    expect(onColumnLayoutChange).not.toHaveBeenCalled();

    // Rows lay out through the canvas subgrid: a width step re-renders the header, and a row only when a column leaves the column window (twice under StrictMode).
    expect(cellRenders).toBe(0);
    expect(rendersPerRow).toBeLessThanOrEqual(2);

    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await frame();
    expect(onColumnLayoutChange).toHaveBeenCalledTimes(1);
  });
});
