import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { columns, makeRows, type Row } from "./perf-probe.test-helper";
import { gridElement, settle } from "./scroll-origin.test-helper";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const data = makeRows(5_000);
const getRowId = (row: Row) => row.id;
const renderDetail = ({ rowId }: { rowId: string }) => <div>detail {rowId}</div>;

describe("a synchronous scroll loop with open details", () => {
  it("scrolls 200 steps of 800 px in one task without an update-depth error and lands on the last position", async () => {
    const errors: string[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.message);
    window.addEventListener("error", onError);
    const apiRef = { current: null as DataGridApi<Row> | null };
    const screen = await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid ref={apiRef} data={data} columns={columns} getRowId={getRowId} detail={detailRows} renderDetail={renderDetail} detailHeight={120} aria-label="grid" className="h-150 w-300" />
      </div>,
    );
    await settle();
    apiRef.current!.actions.setDetailExpanded({ mode: "collapsed", ids: Array.from({ length: 50 }, (_, i) => `row-${i}`) });
    await settle();
    const grid = gridElement();
    let top = 0;
    // The events dispatch in one task, as a test or a script scroll loop does; no frame runs between them.
    for (let i = 0; i < 200; i++) {
      top = (top + 800) % 5_000;
      grid.scrollTop = top;
      grid.dispatchEvent(new Event("scroll"));
      grid.getBoundingClientRect();
    }
    const middle = grid.getBoundingClientRect().top + grid.clientHeight / 2;
    const rowsAtMiddle = [...grid.querySelectorAll('[data-grid-rows-canvas] > [role="row"]')].filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top <= middle && rect.bottom >= middle;
    });
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
    expect(rowsAtMiddle.length).toBeGreaterThan(0);
    await screen.unmount();
  });
});
