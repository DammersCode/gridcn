import { page } from "vitest/browser";
import type { ReactNode } from "react";
import { beforeAll, describe, expect, inject, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, useDataGridActions, type ColumnDef, type DataGridSyncProps } from "../data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import { detailRows } from "../detail-rows";
import { treeData } from "../tree-data";
import { captureLines, findLineFaults, LINE_COLORS_CSS } from "./border-lines.test-helper";
import "@/app/global.css";

type Row = { id: string; name: string; region: string; parentId: string | null };
type Layout = {
  columnWidths?: number[];
  pins?: Partial<Record<number, "start" | "end">>;
  flex?: number;
  rows?: number;
  markers?: boolean;
  grouped?: boolean;
  spare?: boolean;
  pinnedRows?: 1 | 2;
  headerEnd?: boolean;
  error?: boolean;
  direction?: "ltr" | "rtl";
  density?: "compact" | "comfortable";
  rowHeights?: boolean;
  grid?: Pick<DataGridSyncProps<Row>, "defaultGroupBy" | "tree" | "getParentId" | "defaultExpanded" | "detail" | "renderDetail" | "detailHeight" | "defaultDetailExpanded" | "spareRow" | "spareColumn" | "createRow" | "columnActions"> | undefined;
  width?: number;
  /** A selector of the part the layout is about: without it in the picture, the check would pass on a plain grid. */
  shows?: string;
  scroll?: { left?: number; top?: number };
};

const rowsOf = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, region: `R${i % 4}`, parentId: i % 5 === 0 ? null : `r${i - (i % 5)}` }));
const BANDS = [{ id: "band1", name: "Band" }, { id: "band2", name: "Band" }];
const heightOf = (_row: Row, i: number) => 28 + (i % 3) * 9;

function Host({ layout, extra }: { layout: Layout; extra?: ReactNode }) {
  const widths = layout.columnWidths ?? [100, 100, 100, 100, 100, 100, 100, 100];
  const columns: ColumnDef<Row>[] = widths.map((width, i) => ({
    id: `c${i}`,
    header: `C ${i}`,
    accessorKey: "name" as const,
    type: "text" as const,
    ...(layout.flex === i ? { flex: 1 } : { width }),
    ...(layout.pins?.[i] ? { pin: layout.pins[i] } : {}),
  }));
  const pinned = useDataGridPinnedRows({ topRows: BANDS.slice(0, layout.pinnedRows ?? 0), bottomRows: BANDS.slice(0, layout.pinnedRows ?? 0) });
  return (
    <div data-line-audit="" dir={layout.direction ?? "ltr"} style={{ padding: 20 }}>
      <style>{LINE_COLORS_CSS}</style>
      <DataGridProvider<Row>
        data={rowsOf(layout.rows ?? 60)}
        columns={columns}
        getRowId={(r: Row) => r.id}
        plugins={layout.pinnedRows ? [pinned.plugin] : []}
        rowMarkers={layout.markers ? "number" : "none"}
        {...(layout.grouped ? { columnGroups: [{ id: "g", header: "G", children: ["c1", "c2"] }] } : {})}
        {...(layout.spare ? { spareRow: true, createRow: () => rowsOf(1)[0]! } : {})}
        {...(layout.rowHeights ? { getRowHeight: heightOf } : {})}
        {...layout.grid}
      >
        {extra}
        <DataGridRoot
          aria-label="Lines"
          {...(layout.direction && { direction: layout.direction })}
          {...(layout.density && { density: layout.density })}
          {...(layout.headerEnd ? { renderHeaderEnd: () => <button type="button">+</button> } : {})}
          {...(layout.error ? { error: new Error("x") } : {})}
        >
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
      <style>{`[data-line-audit] [aria-label="Lines"] { width: ${layout.width ?? 460}px; height: 328px; }`}</style>
    </div>
  );
}

const PINS = { 0: "start", 7: "end" } as const;
const END = { left: 100_000 };
const GROUPS: Layout["grid"] = { defaultGroupBy: ["c0"] };
const TREE: Layout["grid"] = { tree: treeData, getParentId: (row) => row.parentId, defaultExpanded: { mode: "collapsed", ids: ["r0", "r55"] } };
const detailOf = (id: string): Layout["grid"] => ({ detail: detailRows, renderDetail: () => <p>Detail</p>, detailHeight: 90, defaultDetailExpanded: { mode: "collapsed", ids: [id] } });
const DETAIL_ROW = "[data-grid-detail-panel]";
const GROUP_ROW = "[data-grid-group-row]";
const BAND = "[data-grid-pinned-row-band]";
const SPARE_ROW = "[data-spare-row]";
const CHILD_ROW = '[role="row"][aria-level="2"]';
const SHEET = { spareRow: "grow" as const, spareColumn: "grow" as const, createRow: () => rowsOf(1)[0]!, columnActions: { insert: () => {} } };
const LAYOUTS: Record<string, Layout> = {
  "plain columns": {},
  "plain columns, last column": { scroll: END },
  "plain columns, last row": { scroll: { top: 100_000 } },
  "plain columns, scrolled": { scroll: { left: 37, top: 211 } },
  "columns narrower than the grid": { columnWidths: [100, 100, 100] },
  "columns exactly as wide as the grid": { columnWidths: [100, 100, 100, 158] },
  "few rows": { rows: 3 },
  "pinned columns": { pins: PINS },
  "pinned columns, scrolled": { pins: PINS, scroll: { left: 37, top: 211 } },
  "pinned columns, last column": { pins: PINS, scroll: END },
  "pinned columns narrower than the grid": { pins: { 0: "start", 2: "end" }, columnWidths: [100, 100, 100] },
  "row markers and grouped headers": { markers: true, grouped: true, pins: PINS },
  "pinned rows": { shows: BAND, pinnedRows: 1, markers: true },
  "pinned rows, last row": { shows: BAND, pinnedRows: 1, markers: true, scroll: { top: 100_000 } },
  "pinned rows over few rows": { shows: BAND, pinnedRows: 1, rows: 3 },
  "pinned rows and columns, last cell": { shows: BAND, pinnedRows: 1, pins: PINS, scroll: { left: 100_000, top: 100_000 } },
  "spare row": { shows: SPARE_ROW, spare: true, markers: true },
  "spare row, last row": { shows: SPARE_ROW, spare: true, markers: true, scroll: { top: 100_000 } },
  "spare row over few rows": { shows: SPARE_ROW, spare: true, markers: true, rows: 3 },
  "spare row with pinned columns": { shows: SPARE_ROW, spare: true, pins: PINS, scroll: END },
  "header end": { headerEnd: true, scroll: END },
  "header end with few columns": { headerEnd: true, columnWidths: [100, 100, 100] },
  "header end with a pinned end column": { headerEnd: true, pins: PINS, scroll: END },
  "error bar": { shows: '[role="alert"]', error: true, markers: true },
  "flex column": { columnWidths: [100, 100, 100], flex: 1, width: 461 },
  "flex column with a pinned end column": { columnWidths: [100, 100, 100], flex: 1, pins: { 2: "end" }, width: 461 },
  "right to left": { direction: "rtl", pins: PINS, markers: true },
  "right to left, last column": { direction: "rtl", pins: PINS, markers: true, scroll: { left: -100_000 } },
  "compact density": { density: "compact" },
  "comfortable density": { density: "comfortable" },
  "variable row heights": { rowHeights: true, scroll: { top: 211 } },
  "variable row heights, rows out of view": { rowHeights: true, rows: 400, scroll: { top: 4321 } },
  "variable row heights, last column": { rowHeights: true, scroll: END },
  "variable row heights with a pinned end column": { rowHeights: true, pins: PINS },
  "pinned rows and header end": { shows: BAND, headerEnd: true, pinnedRows: 1, scroll: END },
  "pinned rows and header end with few columns": { shows: BAND, headerEnd: true, pinnedRows: 1, columnWidths: [100, 100, 100] },
  "group rows": { grid: GROUPS, markers: true, shows: GROUP_ROW },
  "group rows, last row": { shows: GROUP_ROW, grid: GROUPS, pins: PINS, scroll: { left: 100_000, top: 100_000 } },
  "tree rows": { grid: TREE, markers: true, shows: CHILD_ROW },
  "tree rows, last row": { shows: CHILD_ROW, grid: TREE, pins: PINS, scroll: { left: 100_000, top: 100_000 } },
  "detail rows": { grid: detailOf("r1"), shows: DETAIL_ROW },
  "detail rows, last row": { grid: detailOf("r11"), rows: 12, scroll: { top: 100_000 }, shows: DETAIL_ROW },
  "blank rows and columns": { grid: SHEET, rows: 3, columnWidths: [100, 100] },
  "blank rows and columns, scrolled": { grid: SHEET, markers: true, scroll: { left: 537, top: 2_111 } },
  "blank rows with a pinned end column": { grid: { ...SHEET, spareColumn: undefined }, rows: 3, pins: PINS, scroll: END },
  "no rows": { rows: 0 },
  "a scaled scroll range": { rows: 1_000_000, scroll: { top: 9_000_001 } },
  "two pinned rows per band": { shows: BAND, pinnedRows: 2, markers: true, scroll: { top: 100_000 } },
  "two pinned columns per side": { pins: { 0: "start", 1: "start", 6: "end", 7: "end" }, scroll: { left: 37, top: 211 } },
  "two pinned columns per side, last column": { pins: { 0: "start", 1: "start", 6: "end", 7: "end" }, scroll: END },
};

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const isInView = (part: Element, grid: Element) => {
  const [a, b] = [part.getBoundingClientRect(), grid.getBoundingClientRect()];
  return a.height > 0 && a.top < b.bottom && a.bottom > b.top;
};

/** Waits until the scroll offset, the rows, and their places stay the same for four frames. */
async function settled(grid: HTMLElement) {
  const read = () => [grid.scrollLeft, grid.scrollTop, ...[...grid.querySelectorAll("[role='row']")].map((row) => `${row.getAttribute("aria-rowindex")}:${row.getBoundingClientRect().top}`)].join();
  for (let same = 0, before = "", i = 0; same < 4 && i < 120; i++) {
    await frame();
    const now = read();
    same = now === before ? same + 1 : 0;
    before = now;
  }
}

async function faultsIn(container: Element, layout: Layout) {
  const grid = container.querySelector<HTMLElement>(":is([role='grid'], [role='treegrid'])")!;
  await settled(grid);
  if (layout.scroll) grid.scrollTo({ left: layout.scroll.left ?? 0, top: layout.scroll.top ?? 0 });
  await settled(grid);
  if (layout.scroll?.left) expect(grid.scrollLeft, "the grid did not scroll sideways").not.toBe(0);
  if (layout.scroll?.top) expect(grid.scrollTop, "the grid did not scroll down").not.toBe(0);
  if (layout.shows) expect([...grid.querySelectorAll(layout.shows)].some((part) => isInView(part, grid)), `no ${layout.shows} in view`).toBe(true);
  const image = await captureLines(grid);
  expect(image.scale).toBeCloseTo(inject("displayScale"), 1);
  return findLineFaults(grid, image);
}

describe("grid lines", () => {
  beforeAll(() => page.viewport(700, 500));

  for (const [name, layout] of Object.entries(LAYOUTS)) {
    it(name, async () => {
      const { container } = await render(<Host layout={layout} />);
      const faults = await faultsIn(container, layout);
      expect(faults, faults.join("\n")).toEqual([]);
    });
  }

  it("moves the lines at the frame when the size of the grid and the number of rows change", async () => {
    const { container, rerender } = await render(<Host layout={{ scroll: END }} />);
    for (const layout of [{ rows: 3 }, { rows: 3, width: 640, columnWidths: [100, 100, 100] }, { rows: 40, width: 300, columnWidths: [100, 100, 100], scroll: { left: 100_000, top: 100_000 } }] satisfies Layout[]) {
      await rerender(<Host layout={layout} />);
      const faults = await faultsIn(container, layout);
      expect(faults, `${JSON.stringify(layout)}\n${faults.join("\n")}`).toEqual([]);
    }
  });

  it("puts the ring of the active cell inside the lines of the cells around it", async () => {
    let actions!: ReturnType<typeof useDataGridActions>;
    const Capture = () => ((actions = useDataGridActions()), null);
    const layout: Layout = { pins: PINS, markers: true, rows: 6 };
    const { container } = await render(<Host layout={layout} extra={<Capture />} />);
    for (const cell of [{ row: 1, col: 0 }, { row: 1, col: 1 }, { row: 5, col: 7 }]) {
      actions.selectCellAt(cell);
      await frame();
      await frame();
      const ring = container.querySelector("[data-grid-active-cell-overlay]")!.getBoundingClientRect();
      const box = container.querySelector(`[data-grid-row-index="${cell.row}"] [aria-colindex="${cell.col + 1}"]`)!.getBoundingClientRect();
      // an end-pinned cell starts one line early, on the end line of the cell before it
      const lineBefore = cell.col === 7 ? 1 : 0;
      for (const [side, distance] of Object.entries({ left: ring.left - box.left - lineBefore, right: ring.right - box.right, top: ring.top - box.top, bottom: ring.bottom - box.bottom }))
        expect(Math.abs(distance), `${side} of the ring in column ${cell.col}`).toBeLessThan(0.02);
    }
  });
});
