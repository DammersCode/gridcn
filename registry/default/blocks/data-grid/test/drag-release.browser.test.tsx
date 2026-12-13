import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { frames } from "./frame-wait.test-helper";
import { columns, makeRows } from "./perf-probe.test-helper";
import "@/app/global.css";

const cellAt = (rowIndex: number, colIndex: number) => document.querySelector<HTMLElement>(`[aria-rowindex="${rowIndex}"] [aria-colindex="${colIndex}"]`)!;

describe("a range drag released in the frame of its last move", () => {
  it("extends the range to the release cell", async () => {
    await render(
      <div style={{ height: 600, width: 900 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[600px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const origin = cellAt(3, 2).getBoundingClientRect();
    const target = cellAt(5, 3).getBoundingClientRect();
    const at = { clientX: target.left + 5, clientY: target.top + 5 };
    cellAt(3, 2).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: origin.left + 5, clientY: origin.top + 5 }));
    await frames(2);
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, ...at }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, ...at }));

    await expect.poll(() => document.querySelectorAll('[role="gridcell"][aria-selected="true"]').length).toBe(6);
  });
});
