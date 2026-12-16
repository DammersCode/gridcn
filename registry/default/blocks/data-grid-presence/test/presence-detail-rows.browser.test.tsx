import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { makeRows, type Row } from "@/registry/default/blocks/data-grid/test/perf-probe.test-helper";
import { settle } from "@/registry/default/blocks/data-grid/test/scroll-origin.test-helper";
import { DETAIL, ROW, all, boxFrom, expectClearOfDetails, frame, pinnedColumns, toggleDetails } from "@/registry/default/blocks/data-grid/test/detail-overlay.test-helper";
import { useDataGridPresence, type ViewRangePresenceHighlight } from "../data-grid-presence";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const apiRef: { current: DataGridApi<Row> | null } = { current: null };
let setHighlights: (next: ViewRangePresenceHighlight[]) => void = () => {};

function Harness() {
  const { plugin, setPresenceHighlights } = useDataGridPresence();
  setHighlights = setPresenceHighlights;
  return (
    <DataGrid ref={apiRef} data={makeRows(40)} columns={pinnedColumns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={({ rowId }) => <div>Detail {rowId}</div>} plugins={[plugin]} className="h-100" />
  );
}

describe("presence overlay over open detail rows", () => {
  it("splits a remote range after an open row and keeps a caret on the data part", async () => {
    await render(
      <div style={{ height: 400, width: 800 }}>
        <Harness />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await settle();
    await toggleDetails(apiRef.current!, "row-2");
    setHighlights([
      { id: "range", color: "rgb(255, 0, 0)", range: { x: 0, y: 1, width: 3, height: 3 }, label: "Ada" },
      { id: "caret", color: "rgb(0, 0, 255)", range: { x: 5, y: 2, width: 1, height: 1 } },
    ]);
    await frame();
    await frame();
    const painted = all(gridAttrSelector("presenceOverlay"));
    const range = painted.filter((el) => el.style.getPropertyValue("--presence-color") === "rgb(255, 0, 0)");
    // Pinned c0 and unpinned c1-c2, each cut into rows 1-2 and row 3.
    expect(range.map((el) => boxFrom(1, el)).sort((a, b) => a.top - b.top)).toEqual([
      { top: 0, height: 2 * ROW },
      { top: 0, height: 2 * ROW },
      { top: 2 * ROW + DETAIL, height: ROW },
      { top: 2 * ROW + DETAIL, height: ROW },
    ]);
    const caret = painted.filter((el) => el.style.getPropertyValue("--presence-color") === "rgb(0, 0, 255)");
    expect(caret.map((el) => boxFrom(2, el))).toEqual([{ top: 0, height: ROW }]);
    expectClearOfDetails([...painted, ...all(gridAttrSelector("presenceLabel"))]);
  });
});
