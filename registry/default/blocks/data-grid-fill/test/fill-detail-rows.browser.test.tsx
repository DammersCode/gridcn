import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { makeRows, type Row } from "@/registry/default/blocks/data-grid/test/perf-probe.test-helper";
import { cellAt, rowAt, settle } from "@/registry/default/blocks/data-grid/test/scroll-origin.test-helper";
import { DETAIL, ROW, all, boxFrom, expectClearOfDetails, frame, pinnedColumns, toggleDetails } from "@/registry/default/blocks/data-grid/test/detail-overlay.test-helper";
import { useDataGridFill } from "../data-grid-fill";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const apiRef: { current: DataGridApi<Row> | null } = { current: null };

function Harness() {
  const { plugin } = useDataGridFill();
  return (
    <DataGrid ref={apiRef} data={makeRows(40)} columns={pinnedColumns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={({ rowId }) => <div>Detail {rowId}</div>} plugins={[plugin]} className="h-100" />
  );
}

async function mount() {
  await render(
    <div style={{ height: 400, width: 800 }}>
      <Harness />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return apiRef.current!;
}

const handle = () => document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;

describe("fill overlay over open detail rows", () => {
  it.each([2, 7])("puts the fill handle of a range ending on an open row at its data bottom (column c%i)", async (col) => {
    const api = await mount();
    await toggleDetails(api, "row-2");
    api.actions.selectCellAt({ row: 1, col });
    api.actions.extendToAt({ row: 2, col });
    await frame();
    expect(Math.round(handle().getBoundingClientRect().bottom)).toBe(Math.round(rowAt(2).getBoundingClientRect().bottom));
    expect(handle().style.insetInlineStart !== "").toBe(col === 7);
  });

  it("splits the fill preview after an open row", async () => {
    const api = await mount();
    await toggleDetails(api, "row-2");
    api.actions.selectCellAt({ row: 1, col: 2 });
    await frame();
    const target = cellAt(3, "c2").getBoundingClientRect();
    handle().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: target.left + 5, clientY: target.top + 5 }));
    await frame();
    await frame();
    const previews = all(gridAttrSelector("fillPreview"));
    document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
    expect(previews.length).toBeGreaterThan(1);
    expectClearOfDetails(previews);
    const pieces = previews.map((el) => boxFrom(3, el)).sort((a, b) => a.top - b.top);
    // The last piece ends at the data bottom of row 3.
    expect(pieces.at(-1)!.top + pieces.at(-1)!.height).toBe(ROW);
  });
});
