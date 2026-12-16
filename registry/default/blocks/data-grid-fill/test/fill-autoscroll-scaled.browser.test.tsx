import { page, userEvent } from "vitest/browser";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { cellAt, gridElement, mountedRows, settle } from "@/registry/default/blocks/data-grid/test/scroll-origin.test-helper";
import { useDataGridFill } from "../data-grid-fill";
import "@/app/global.css";

type NumRow = { id: string; value: number };
const columns = defineColumns<NumRow>()([{ id: "value", header: "Value", accessorKey: "value", type: "number", width: 100 }] as const);
const rows: NumRow[] = Array.from({ length: 1_000_000 }, (_, i) => ({ id: `row-${i}`, value: i }));
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function Harness() {
  const { plugin } = useDataGridFill();
  return (
    <DataGridProvider defaultData={rows} columns={columns} getRowId={(r) => r.id} plugins={[plugin]}>
      <DataGridRoot className="h-[400px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

function firstVisibleRow(): number {
  const top = document.querySelector("[data-grid-header-layer]")!.getBoundingClientRect().bottom;
  const visible = mountedRows().filter((r) => r.getBoundingClientRect().bottom > top + 1);
  visible.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  return Number(visible[0]!.dataset["gridRowIndex"]);
}

it("autoscrolls a fill drag by content px when the scroll range is scaled", async () => {
  await render(<div style={{ height: 400 }}><Harness /></div>);
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  const grid = gridElement();
  grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.5);
  await settle();
  const source = firstVisibleRow() + 2;
  await userEvent.click(cellAt(source, "value"));
  const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
  const x = handle.getBoundingClientRect().left;
  const below = grid.getBoundingClientRect().bottom - 4;
  const before = firstVisibleRow();
  handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
  const frames = 20;
  for (let i = 0; i < frames; i++) {
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x, clientY: below }));
    await frame();
  }
  document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
  await settle();
  // 16 px per frame moves about 9 rows of 36 px; scaled px would move about 2.4 times as far.
  expect(firstVisibleRow() - before).toBeGreaterThan(0);
  expect(firstVisibleRow() - before).toBeLessThanOrEqual(Math.ceil((frames * 16) / 36) + 1);
});
