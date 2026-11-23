import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { MAX_ROW_TRACKS } from "../virtualization/row-tracks";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { gridElement, mountedRows, rowAt } from "./scroll-origin.test-helper";
import "@/app/global.css";

const HEIGHTS = [24, 61, 37, 90];
const heightOf = (i: number) => HEIGHTS[i % HEIGHTS.length]!;
const offsetOf = (row: number) => {
  let offset = 0;
  for (let i = 0; i < row; i++) offset += heightOf(i);
  return offset;
};
const getRowHeight = (_row: Row, dataRowIndex: number) => heightOf(dataRowIndex);

const columns = Array.from({ length: 5 }, (_, i) => ({
  id: `c${i}`,
  header: `Col ${i}`,
  accessorKey: "name" as const,
  type: "text" as const,
  width: 150,
}));

const canvas = () => gridElement().querySelector<HTMLElement>("[data-grid-rows-canvas]")!;

async function mount(rowCount: number, withHeights = true) {
  await render(
    <div style={{ height: 400, width: 800 }}>
      <DataGrid data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id} getRowHeight={withHeights ? getRowHeight : undefined} className="h-100 w-200" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
}

/** Every mounted row sits at its geometry offset from row 0 with its own height, so no gap or overlap exists. */
function expectRowsAtGeometry(origin: { row: number; top: number }) {
  const rows = mountedRows().map((el) => ({ index: Number(el.dataset["gridRowIndex"]), rect: el.getBoundingClientRect() })).sort((a, b) => a.index - b.index);
  expect(rows.length).toBeGreaterThan(3);
  for (const { index, rect } of rows) {
    expect(Math.abs(rect.top - origin.top - (offsetOf(index) - offsetOf(origin.row)))).toBeLessThan(0.02);
    expect(Math.abs(rect.height - heightOf(index))).toBeLessThan(0.02);
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.index === rows[i - 1]!.index + 1) expect(Math.abs(rows[i]!.rect.top - rows[i - 1]!.rect.bottom)).toBeLessThan(0.02);
  }
}

describe("variable row heights: row tracks", () => {
  it("places each row at its prefix offset with its own height", async () => {
    await mount(2000);
    expectRowsAtGeometry({ row: 0, top: rowAt(0).getBoundingClientRect().top });
  });

  it("gives the canvas one whole-px track per row from the grid origin, at most the track bound", async () => {
    await mount(2000);
    const tracks = canvas().style.gridTemplateRows.split(" ");
    expect(tracks.length).toBe(MAX_ROW_TRACKS);
    expect(tracks.slice(0, HEIGHTS.length)).toEqual(HEIGHTS.map((h) => `${h}px`));
  });

  it("stops the tracks at the last row of a short grid", async () => {
    await mount(7);
    expect(canvas().style.gridTemplateRows.split(" ")).toHaveLength(7);
  });

  it("keeps the uniform canvas style without getRowHeight", async () => {
    await mount(2000, false);
    expect(canvas().getAttribute("style")).not.toContain("grid-template-rows");
    expect(canvas().style.gridAutoRows).toBe("36px");
  });
});
