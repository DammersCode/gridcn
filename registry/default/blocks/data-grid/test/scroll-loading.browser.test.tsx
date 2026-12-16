import { page } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
// real stylesheet — layout/scroll must be real for these probes to mean anything
import "@/app/global.css";

const HEADER_HEIGHT = 36;
const ROW_HEIGHT = 36;

type Row = { id: string; name: string };

/**
 * A sparse rows array with holes at every index not in `loadedIndices` — mirrors a lazy-loading
 * add-on's partial `data`. Cast to `Row[]` at the boundary: `DataGridProps.data` is typed
 * `readonly TData[]` (a real lazy-loading add-on's array is genuinely sparse at runtime while
 * still claiming `TData[]` for its loaded elements), matching how the store itself treats
 * `data[i]` as possibly `undefined` regardless of the declared element type.
 */
function makeSparseRows(count: number, loadedIndices: Set<number>): Row[] {
  const rows: (Row | undefined)[] = [];
  for (let i = 0; i < count; i++) {
    rows.push(loadedIndices.has(i) ? { id: `row-${i}`, name: `Person ${i}` } : undefined);
  }
  return rows as Row[];
}

const columns = [
  { id: "id", header: "ID", accessorKey: "id" as const, type: "text" as const, width: 120 },
  { id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 180 },
];

describe("skeleton rows for undefined data holes", () => {
  it("renders skeleton cells (aria-busy, shimmer block) for an undefined row, marker column still shows the row number", async () => {
    const data = makeSparseRows(100, new Set([0, 1, 2]));
    await render(
      <div style={{ height: 360, width: 600 }}>
        <DataGrid
          data={data}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-90 w-150"
          rowMarkers="number"
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const rows = [...document.querySelectorAll<HTMLElement>('[role="row"][aria-rowindex]')];
    // aria-rowindex 2 is data row 0 (loaded), aria-rowindex 5 is data row 3 (a hole).
    const loadedRow = rows.find((r) => r.getAttribute("aria-rowindex") === "2")!;
    const skeletonRow = rows.find((r) => r.getAttribute("aria-rowindex") === "5")!;

    expect(loadedRow.getAttribute("aria-busy")).toBeNull();
    expect(skeletonRow.getAttribute("aria-busy")).toBe("true");

    const skeletonCells = skeletonRow.querySelectorAll('[role="gridcell"][data-skeleton]');
    expect(skeletonCells.length).toBe(columns.length);
    for (const cell of skeletonCells) {
      expect(cell.querySelector(".motion-safe\\:animate-pulse")).not.toBeNull();
      expect(cell.getAttribute("aria-busy")).toBe("true");
    }

    // marker column shows the row number regardless of data (index-derived, not read from `row`).
    const marker = skeletonRow.querySelector(gridAttrSelector("markerNumber"));
    expect(marker?.textContent).toBe("4"); // viewRowIndex 3 + 1

    // a loaded row renders real text content, no shimmer. `[data-column-id]` excludes the marker cell (also role=gridcell).
    const loadedCells = loadedRow.querySelectorAll('[role="gridcell"][data-column-id]');
    expect(loadedCells[0]!.textContent).toBe("row-0");
    expect(loadedRow.querySelector(".motion-safe\\:animate-pulse")).toBeNull();
  });

  it("an undefined row flipping to defined replaces the skeleton with real content (same DOM row, keyed by index fallback)", async () => {
    const initialData = makeSparseRows(50, new Set());
    const screen = await render(
      <div style={{ height: 360, width: 600 }}>
        <DataGrid data={initialData} columns={columns} getRowId={(r) => r.id} className="h-90 w-150" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const rowsBefore = [...document.querySelectorAll<HTMLElement>('[role="row"][aria-rowindex]')];
    const firstDataRow = rowsBefore.find((r) => r.getAttribute("aria-rowindex") === "2")!;
    expect(firstDataRow.getAttribute("aria-busy")).toBe("true");
    expect(firstDataRow.querySelector(".motion-safe\\:animate-pulse")).not.toBeNull();

    const filledData = makeSparseRows(50, new Set([0]));
    await screen.rerender(
      <div style={{ height: 360, width: 600 }}>
        <DataGrid data={filledData} columns={columns} getRowId={(r) => r.id} className="h-90 w-150" />
      </div>,
    );

    const rowsAfter = [...document.querySelectorAll<HTMLElement>('[role="row"][aria-rowindex]')];
    const filledRow = rowsAfter.find((r) => r.getAttribute("aria-rowindex") === "2")!;
    expect(filledRow.getAttribute("aria-busy")).toBeNull();
    expect(filledRow.querySelector(".motion-safe\\:animate-pulse")).toBeNull();
    expect(filledRow.querySelectorAll('[role="gridcell"]')[0]!.textContent).toBe("row-0");
  });

  it("double-click on a skeleton cell does not open an editor", async () => {
    const data = makeSparseRows(50, new Set());
    await render(
      <div style={{ height: 360, width: 600 }}>
        <DataGrid data={data} columns={columns} getRowId={(r) => r.id} className="h-90 w-150" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const cell = document.querySelector<HTMLElement>('[role="gridcell"][data-skeleton]')!;
    cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
  });
});

/** Resolves once the spy stays silent for 20 frames, which outlasts the 150ms isScrolling debounce whose settle commit can still notify. */
async function untilQuiet(spy: { mock: { calls: unknown[] } }) {
  let calls = spy.mock.calls.length;
  for (let quiet = 0; quiet < 20; quiet++) {
    await new Promise((r) => requestAnimationFrame(r));
    if (spy.mock.calls.length !== calls) {
      calls = spy.mock.calls.length;
      quiet = -1;
    }
  }
}

describe("onRenderedRowsChange", () => {
  function renderGrid(rowCount: number, onRenderedRowsChange: (range: { start: number; end: number }) => void) {
    const rows: Row[] = [];
    for (let i = 0; i < rowCount; i++) rows.push({ id: `row-${i}`, name: `Person ${i}` });
    return render(
      <div style={{ height: 360, width: 600 }}>
        <DataGrid
          data={rows}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-90 w-150"
          onRenderedRowsChange={onRenderedRowsChange}
        />
      </div>,
    );
  }

  it("fires exactly once on mount, with the real measured range (not the pre-measurement fallback)", async () => {
    const onRenderedRowsChange = vi.fn();
    await renderGrid(10_000, onRenderedRowsChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    // Mount commits an unmeasured fallback window first; only the measured window may reach the consumer.
    expect(onRenderedRowsChange).toHaveBeenCalledTimes(1);
    const [range] = onRenderedRowsChange.mock.calls[0]! as [{ start: number; end: number }];
    expect(range.start).toBe(0);
    expect(range.end).toBeGreaterThan(0);
  });

  it("fires again after a scroll that shifts the window, with the new range", async () => {
    const onRenderedRowsChange = vi.fn();
    await renderGrid(10_000, onRenderedRowsChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    onRenderedRowsChange.mockClear();

    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    grid.scrollTop = 500 * ROW_HEIGHT;
    grid.dispatchEvent(new Event("scroll"));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    expect(onRenderedRowsChange).toHaveBeenCalled();
    const lastCall = onRenderedRowsChange.mock.calls.at(-1) as [{ start: number; end: number }];
    const [range] = lastCall;
    const expectedStart = Math.floor((500 * ROW_HEIGHT - HEADER_HEIGHT) / ROW_HEIGHT);
    // allow for overscan slack either side rather than pinning the exact overscanned value.
    expect(range.start).toBeGreaterThan(0);
    expect(Math.abs(range.start - expectedStart)).toBeLessThan(50);
  });

  it("does NOT fire again on a same-window scroll tick within an ongoing drag", async () => {
    const onRenderedRowsChange = vi.fn();
    await renderGrid(10_000, onRenderedRowsChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    // Let the mount commits and the 150ms settle (which re-narrows the overscan) land before mockClear. Mid-row (+18px) keeps the jitter from crossing a row boundary.
    grid.scrollTop = 500 * ROW_HEIGHT + 18;
    grid.dispatchEvent(new Event("scroll"));
    await untilQuiet(onRenderedRowsChange);

    // Same-direction +1px ticks keep decaying the velocity estimate and narrowing `end`; run enough ticks to settle it before measuring.
    for (let i = 1; i <= 10; i++) {
      grid.scrollTop += 1;
      grid.dispatchEvent(new Event("scroll"));
    }
    await new Promise((r) => requestAnimationFrame(r));
    onRenderedRowsChange.mockClear();

    // Same-direction sub-pixel deltas stay inside the settled buffer, so {start,end} is unchanged. Alternating deltas flip the leading edge and legitimately shift it.
    for (let i = 1; i <= 5; i++) {
      grid.scrollTop += 1;
      grid.dispatchEvent(new Event("scroll"));
    }
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    expect(onRenderedRowsChange).not.toHaveBeenCalled();
  });
});
