import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridFill } from "../data-grid-fill";
import "@/app/global.css";

type NumRow = { id: string; label: string; value: number };

const columns = defineColumns<NumRow>()([
  { id: "label", header: "Label", accessorKey: "label", type: "text", width: 120 },
  { id: "value", header: "Value", accessorKey: "value", type: "number", width: 100 },
] as const);
const HEIGHTS = [24, 61, 37, 90, 30, 30];

function Harness({ data, onDataChange, direction = "ltr" }: { data: NumRow[]; onDataChange: (next: readonly NumRow[], change: DataChange<NumRow>) => void; direction?: "ltr" | "rtl" }) {
  const { plugin } = useDataGridFill();
  return (
    <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} getRowHeight={(_row, i) => HEIGHTS[i]!} onDataChange={onDataChange} plugins={[plugin]}>
      <DataGridRoot direction={direction} className="h-[600px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

const cell = (row: number, columnId = "value") => document.querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${row}"] [role="gridcell"][data-column-id="${columnId}"]`)!;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("fill drag with variable row heights", () => {
  it("fills through the row under the pointer near the bottom of a tall row", async () => {
    const onDataChange = vi.fn<(next: readonly NumRow[], change: DataChange<NumRow>) => void>();
    const data = HEIGHTS.map((_, i) => ({ id: `row-${i}`, label: `L${i}`, value: i === 0 ? 2 : i === 1 ? 4 : 0 }));
    await render(
      <div style={{ height: 600 }}>
        <Harness data={data} onDataChange={onDataChange} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(cell(0));
    await userEvent.keyboard("{Shift>}");
    cell(1).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
    await userEvent.keyboard("{/Shift}");

    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const target = cell(3).getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    // 3 px above the bottom of the 90 px row 3: a uniform 36 px hit test resolves to row 5.
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: target.left + 5, clientY: target.bottom - 3 }));
    await nextFrame();
    await nextFrame();
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));

    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(onDataChange.mock.calls[0]![0].map((r) => r.value)).toEqual([2, 4, 6, 8, 0, 0]);
  });

  it("resolves the column under the pointer in RTL", async () => {
    const onDataChange = vi.fn<(next: readonly NumRow[], change: DataChange<NumRow>) => void>();
    const data = HEIGHTS.map((_, i) => ({ id: `row-${i}`, label: `L${i}`, value: i + 1 }));
    await render(
      <div dir="rtl" style={{ height: 600 }}>
        <Harness data={data} onDataChange={onDataChange} direction="rtl" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(cell(1));
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    // The label column sits at the inline start, on the right in RTL.
    const target = cell(1, "label").getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: target.right - 5, clientY: target.top + target.height / 2 }));
    await nextFrame();
    await nextFrame();
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));

    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(onDataChange.mock.calls[0]![0][1]!.label).toBe("2");
  });
});
