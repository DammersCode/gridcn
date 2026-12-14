import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";
import DataGridDemo from "@/registry/default/examples/data-grid-demo";
import { GRID_ATTR, gridAttrSelector } from "../data-grid-sdk";
import "@/app/global.css";

function cellAt(row: number, col: number): HTMLElement {
  const el = document.querySelector(`[role="row"][${GRID_ATTR.rowIndex}="${row}"] [role="gridcell"][aria-colindex="${col + 2}"]`);
  if (!el) throw new Error(`cell ${row},${col} not found`);
  return el as HTMLElement;
}

describe("overlay paint order", () => {
  // Cells are position:relative, so an unpositioned overlay paints below their opaque backgrounds.
  // Overlays must be positioned: DOM order then keeps them above plain cells, below pinned cells (z-1) and the active ring (z-10).
  it("selection overlay is positioned and spans the keyboard-extended range", async () => {
    await render(<DataGridDemo />);
    await vi.waitFor(() => cellAt(3, 0));

    await userEvent.click(cellAt(1, 0));
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{ArrowRight}{/Shift}");
    await userEvent.unhover(cellAt(1, 0));

    await vi.waitFor(() => {
      const overlay = document.querySelector<HTMLElement>(gridAttrSelector("selectionOverlay"));
      expect(overlay).not.toBeNull();
      expect(getComputedStyle(overlay!).position).toBe("absolute");

      const rect = overlay!.getBoundingClientRect();
      const topCell = cellAt(1, 0).getBoundingClientRect();
      const bottomCell = cellAt(3, 0).getBoundingClientRect();
      expect(Math.abs(rect.top - topCell.top)).toBeLessThan(2);
      expect(Math.abs(rect.bottom - bottomCell.bottom)).toBeLessThan(2);
    });
  });
});
