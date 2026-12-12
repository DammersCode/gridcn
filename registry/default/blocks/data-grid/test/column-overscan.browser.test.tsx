import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { gridElement, rowAt, settle } from "./scroll-origin.test-helper";
import "@/app/global.css";

type Row = { id: string; [key: string]: string };

const columnIds = Array.from({ length: 30 }, (_, i) => `c${i}`);
const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(" ");
const columns = columnIds.map((id) => ({ id, header: id.toUpperCase(), accessorKey: id, width: 100, renderCell: ({ value }: { value: unknown }) => <div className="whitespace-normal py-1">{String(value)}</div> }));
// only column 25, far outside a 600px view, wraps to many lines
const rows: Row[] = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, ...Object.fromEntries(columnIds.map((id) => [id, id === "c25" ? words(20) : `v${i}`])) }));

const renderedColumns = () => new Set([...document.querySelectorAll('[role="row"][data-grid-row-index="0"] [role="gridcell"]')].map((cell) => cell.getAttribute("data-column-id")));

async function mount(columnOverscan: number | undefined, autoHeights = false) {
  await render(<DataGrid aria-label="Notes" data={rows} columns={columns} getRowId={(r) => r.id} columnOverscan={columnOverscan} rowHeight={36} className="h-[300px] w-[600px]" {...(autoHeights ? { getRowHeight: () => "auto" as const } : {})} />);
  await expect.poll(() => document.querySelector('[role="gridcell"]')).not.toBeNull();
  await settle();
}

afterEach(() => cleanup());

describe("columnOverscan", () => {
  it.each([Number.NaN, -3])("%s renders the columns in view plus the default one column", async (overscan) => {
    await mount(overscan);
    expect(renderedColumns()).toEqual(new Set(columnIds.slice(0, 7)));
  });

  it.each([Infinity, 100])('%s mounts every column, so "auto" row heights hold while the grid scrolls sideways', async (overscan) => {
    await mount(overscan, true);
    expect(renderedColumns().size).toBe(30);
    const before = rowAt(0).getBoundingClientRect().height;
    expect(before).toBeGreaterThan(100);
    gridElement().scrollLeft = 2400;
    await settle();
    expect(rowAt(0).getBoundingClientRect().height).toBe(before);
  });

  it('without it, a tall cell outside the view grows its "auto" row on a sideways scroll', async () => {
    await mount(undefined, true);
    const before = rowAt(0).getBoundingClientRect().height;
    gridElement().scrollLeft = 2400;
    await settle();
    expect(rowAt(0).getBoundingClientRect().height).toBeGreaterThan(before);
  });
});
