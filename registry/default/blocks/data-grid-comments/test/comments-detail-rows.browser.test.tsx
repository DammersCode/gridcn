import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { makeRows, type Row } from "@/registry/default/blocks/data-grid/test/perf-probe.test-helper";
import { settle } from "@/registry/default/blocks/data-grid/test/scroll-origin.test-helper";
import { DETAIL, ROW, all, boxFrom, expectClearOfDetails, pinnedColumns, toggleDetails } from "@/registry/default/blocks/data-grid/test/detail-overlay.test-helper";
import { useDataGridComments } from "../data-grid-comments";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const apiRef: { current: DataGridApi<Row> | null } = { current: null };
const comment = (id: string, columnId: string) => ({ id, rowId: "row-2", columnId, text: "Check", createdAt: 0, updatedAt: 0, version: 1, resolved: false });

function Harness() {
  const { plugin } = useDataGridComments({ defaultComments: [comment("a", "c3"), comment("b", "c7")] });
  return (
    <DataGrid ref={apiRef} data={makeRows(40)} columns={pinnedColumns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={({ rowId }) => <div>Detail {rowId}</div>} plugins={[plugin]} className="h-100" />
  );
}

describe("comment markers over open detail rows", () => {
  it("keeps the marker cells of an open row on its data part, pinned or not", async () => {
    await render(
      <div style={{ height: 400, width: 800 }}>
        <Harness />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await settle();
    await toggleDetails(apiRef.current!, "row-2");
    const markers = all("[data-grid-comment-marker-cell]");
    expect(markers).toHaveLength(2);
    expect(markers.map((el) => boxFrom(2, el))).toEqual([
      { top: 0, height: ROW },
      { top: 0, height: ROW },
    ]);
    expectClearOfDetails(markers);
  });
});
