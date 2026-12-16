import { trackRenders } from "./render-counter.test-helper";
import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import type { ReactNode } from "react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { cellAt, gridElement } from "./scroll-origin.test-helper";
import { CommitProbe } from "./commit-count.test-helper";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const mounted = async () => {
  const cellCount = () => gridElement().querySelectorAll('[role="gridcell"]').length;
  await vi.waitFor(() => expect(cellCount()).toBeGreaterThan(0));
  let last = -1;
  for (let stable = 0; stable < 2; ) {
    await frames();
    stable = cellCount() === last ? stable + 1 : 0;
    last = cellCount();
  }
};
const data = makeRows(500);
const getRowId = (row: Row) => row.id;
const columns = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, header: `Col ${i}`, accessorKey: "name" as const, type: "text" as const, width: 150 }));

function Grid({ apiRef, renderDetail, hasDetail }: { apiRef: { current: DataGridApi<Row> | null }; renderDetail: (ctx: { rowId: string }) => ReactNode; hasDetail?: (row: Row) => boolean }) {
  return (
    <div style={{ height: 400, width: 700 }}>
      <DataGrid ref={apiRef} data={data} columns={columns} getRowId={getRowId} detailHeight={100} detail={detailRows} renderDetail={renderDetail} hasDetail={hasDetail} className="h-100" />
    </div>
  );
}

describe("render counts of detail rows", () => {
  it("mounts every cell once with renderDetail, like a grid without it", async () => {
    const tracker = trackRenders();
    const apiRef = { current: null as DataGridApi<Row> | null };
    const mountCells = async (renderDetail?: (ctx: { rowId: string }) => ReactNode) => {
      tracker.reset();
      const screen = await render(
        <div style={{ height: 400, width: 700 }}>
          <DataGrid ref={apiRef} data={data} columns={columns} getRowId={getRowId} detail={detailRows} renderDetail={renderDetail} className="h-100" />
        </div>,
      );
      await mounted();
      const count = tracker.count("DataGridCellImpl");
      await screen.unmount();
      return count;
    };
    const plain = await mountCells();
    expect(plain).toBeGreaterThan(0);
    expect(await mountCells(({ rowId }) => rowId)).toBe(plain);
  });

  it("re-renders only the toggled row; scroll and selection never call renderDetail again; a new renderDetail re-renders only the panels", async () => {
    const tracker = trackRenders();
    const calls: string[] = [];
    const renderDetail = ({ rowId }: { rowId: string }) => (
      <CommitProbe onCommit={() => calls.push(rowId)}>
        <span>Detail {rowId}</span>
      </CommitProbe>
    );
    const apiRef = { current: null as DataGridApi<Row> | null };
    const screen = await render(<Grid apiRef={apiRef} renderDetail={renderDetail} />);
    await mounted();
    const api = apiRef.current!;
    api.actions.toggleDetail("row-1");
    await frames();
    api.actions.toggleDetail("row-3");
    await frames();

    tracker.reset();
    calls.length = 0;
    api.actions.toggleDetail("row-2");
    await frames();
    expect(tracker.count("DataGridRow")).toBe(1);
    expect(tracker.count("DataGridCellImpl")).toBe(1);
    expect(calls).toEqual(["row-2"]);

    tracker.reset();
    calls.length = 0;
    await userEvent.click(cellAt(4, "c1"));
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    gridElement().scrollTop = 40;
    await frames();
    gridElement().scrollLeft = 30;
    await frames();
    expect(calls).toEqual([]);
    expect(tracker.count("DetailContent")).toBe(0);

    tracker.reset();
    await screen.rerender(<Grid apiRef={apiRef} renderDetail={(ctx) => renderDetail(ctx)} />);
    await frames();
    expect([...calls].sort()).toEqual(["row-1", "row-2", "row-3"]);
    expect(tracker.count("DataGridRow")).toBe(0);
    await screen.unmount();
  });

  it("applies a new hasDetail with no detail row open and re-renders only the rows it flips", async () => {
    const tracker = trackRenders();
    const apiRef = { current: null as DataGridApi<Row> | null };
    const renderDetail = ({ rowId }: { rowId: string }) => rowId;
    const toggleOf = (viewRow: number) => cellAt(viewRow, "c0").querySelector("[data-grid-detail-toggle]");
    const screen = await render(<Grid apiRef={apiRef} renderDetail={renderDetail} hasDetail={() => true} />);
    await mounted();
    expect(toggleOf(1)).not.toBeNull();
    tracker.reset();
    await screen.rerender(<Grid apiRef={apiRef} renderDetail={renderDetail} hasDetail={() => true} />);
    await frames();
    expect(tracker.count("DataGridRow")).toBe(0);
    await screen.rerender(<Grid apiRef={apiRef} renderDetail={renderDetail} hasDetail={(row) => row.id !== "row-1"} />);
    await expect.poll(() => toggleOf(1)).toBeNull();
    expect(toggleOf(2)).not.toBeNull();
    expect(tracker.count("DataGridRow")).toBe(1);
    await screen.unmount();
  });
});
