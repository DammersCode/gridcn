import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  type DataChange,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridFill } from "../data-grid-fill";
import type { ProcessFillContext } from "../data-grid-fill";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import {
  cellAt,
  expectEdgesWithin,
  firstRowHeight,
  gridElement,
  originRebased,
  scrollByTicks,
  unionRect,
} from "@/registry/default/blocks/data-grid/test/scroll-origin.test-helper";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply — without it the layout bug can't reproduce
import "@/app/global.css";

type NumRow = { id: string; label: string; value: number };

const fillColumns = defineColumns<NumRow>()([
  { id: "label", header: "Label", accessorKey: "label", type: "text", width: 120 },
  { id: "value", header: "Value", accessorKey: "value", type: "number", width: 100 },
] as const);

function makeFillRows(count: number): NumRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, label: `L${i}`, value: i }));
}

/** Typed `onDataChange` spy so `.mock.calls[0]` destructures as `NumRow[]`, not `any[]`. */
function mockDataChangeFn() {
  return vi.fn<(next: readonly NumRow[], change: DataChange<NumRow>) => void>();
}

/** Composes the fill add-on's hook with a real provider/root, mirroring the `data-grid-presence` test's harness pattern — the fill plugin's Mount runs the pointer engine inside the root's subtree where scrollRef/layout live. */
function renderFillGrid(
  data: NumRow[],
  onDataChange?: (next: readonly NumRow[], change: DataChange<NumRow>) => void,
  processFill?: (ctx: ProcessFillContext) => string[][] | false,
) {
  function Harness() {
    const { plugin } = useDataGridFill({ processFill });
    return (
      <DataGridProvider data={data} columns={fillColumns} getRowId={(r) => r.id} onDataChange={onDataChange} plugins={[plugin]}>
        <DataGridRoot className="h-[600px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  return render(
    <div style={{ height: 600 }}>
      <Harness />
    </div>,
  );
}

function fillCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')];
}

/** Selects the "value" column's rows [0, height) by clicking row 0 then shift-clicking the last row. */
async function selectValueColumn(height: number) {
  const cells = fillCells();
  const stride = fillColumns.length;
  await userEvent.click(cells[1]!); // row 0, "value" column
  if (height > 1) {
    await userEvent.keyboard("{Shift>}");
    await cells[1 + (height - 1) * stride]!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }),
    );
    await userEvent.keyboard("{/Shift}");
  }
}

async function dragHandleToRow(targetViewRow: number, opts?: { altKey?: boolean; releaseInSameFrame?: boolean }) {
  const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
  expect(handle).not.toBeNull();
  const stride = fillColumns.length;
  const targetCell = fillCells()[1 + targetViewRow * stride]!;
  const targetRect = targetCell.getBoundingClientRect();

  await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
  document.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      pointerId: 1,
      clientX: targetRect.left + 5,
      clientY: targetRect.top + 5,
      altKey: opts?.altKey ?? false,
    }),
  );
  if (!opts?.releaseInSameFrame) {
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
  }
  document.dispatchEvent(
    new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, altKey: opts?.altKey ?? false }),
  );
}

describe("data-grid-fill add-on", () => {
  it("dragging the handle 3 rows down over 2,4 extends an arithmetic series (6,8,10)", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2); // selects rows 0-1: values 2, 4

    await dragHandleToRow(4); // extend down through row 4 (3 more rows: 2,3,4)

    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [nextData] = onDataChange.mock.calls[0]!;
    expect(nextData.map((r) => r.value)).toEqual([2, 4, 6, 8, 10, 5]);
  });

  it("a release in the same frame as the last move fills to the release row", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await selectValueColumn(2);

    await dragHandleToRow(4, { releaseInSameFrame: true });

    expect(onDataChange.mock.calls[0]![0].map((r) => r.value)).toEqual([2, 4, 6, 8, 10, 5]);
  });

  it("a refused pointer capture does not break the drag", async () => {
    const refuse = vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {
      throw new DOMException("refused", "NotFoundError");
    });
    try {
      const onDataChange = mockDataChangeFn();
      const data = makeFillRows(6);
      data[0]!.value = 2;
      data[1]!.value = 4;
      await renderFillGrid(data, onDataChange);
      await selectValueColumn(2);

      await dragHandleToRow(4);

      expect(refuse).toHaveBeenCalled();
      expect(onDataChange.mock.calls[0]![0].map((r) => r.value)).toEqual([2, 4, 6, 8, 10, 5]);
    } finally {
      refuse.mockRestore();
    }
  });

  it("processFill's cells is the computed fill pattern, not the destination's stale content", async () => {
    const onDataChange = mockDataChangeFn();
    const processFill = vi.fn((ctx: ProcessFillContext): string[][] | false => ctx.cells);
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange, processFill);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2); // selects rows 0-1: values 2, 4
    await dragHandleToRow(4); // extend down through row 4 (3 more rows: 2,3,4)

    expect(processFill).toHaveBeenCalledTimes(1);
    const [args] = processFill.mock.calls[0]!;
    // the destination rows were 2,3,4 (untouched) before the fill — cells must be the extrapolated 6,8,10, not that.
    expect(args.cells).toEqual([["6"], ["8"], ["10"]]);
  });

  it("Alt-drag forces plain-copy tiling instead of series extrapolation", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    await dragHandleToRow(4, { altKey: true });

    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [nextData] = onDataChange.mock.calls[0]!;
    // forceCopy tiles the 2-row source: 2,4,2 for the 3 new rows
    expect(nextData.map((r) => r.value)).toEqual([2, 4, 2, 4, 2, 5]);
  });

  it("a diagonal drag snaps to a single orthogonal axis (no diagonal fill)", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);

    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    // drag diagonally down+left — "value" is the rightmost column, so left has nowhere to go;
    // the vertical distance dominates and the snap must pick "down", not a combined rect.
    const targetCell = fillCells()[1 + 4 * fillColumns.length]!;
    const targetRect = targetCell.getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: targetRect.left - 200, clientY: targetRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));

    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [nextData] = onDataChange.mock.calls[0]!;
    // only the "value" column's rows extended — a diagonal/combined fill would also touch "label".
    expect(nextData.map((r) => r.value)).toEqual([2, 4, 6, 8, 10, 5]);
    expect(nextData.map((r) => r.label)).toEqual(["L0", "L1", "L2", "L3", "L4", "L5"]);
  });

  it("shows a dashed preview rect during the drag and clears it after release", async () => {
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const targetCell = fillCells()[1 + 4 * fillColumns.length]!;
    const targetRect = targetCell.getBoundingClientRect();

    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: targetRect.left + 5, clientY: targetRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    expect(document.querySelector(gridAttrSelector("fillPreview"))).not.toBeNull();

    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();
  });

  it("Escape mid-drag cancels the fill: clears the preview and discards on the eventual pointerup", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const targetCell = fillCells()[1 + 4 * fillColumns.length]!;
    const targetRect = targetCell.getBoundingClientRect();

    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: targetRect.left + 5, clientY: targetRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).not.toBeNull();

    await userEvent.keyboard("{Escape}");
    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();

    // the drag was torn down by Escape, so the eventual pointerup must not commit any fill.
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("a cancelled pointer (pointercancel) mid-drag discards the fill", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const targetRect = fillCells()[1 + 4 * fillColumns.length]!.getBoundingClientRect();

    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: targetRect.left + 5, clientY: targetRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).not.toBeNull();

    document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("a lost pointer capture mid-drag discards the fill", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const targetRect = fillCells()[1 + 4 * fillColumns.length]!.getBoundingClientRect();

    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: targetRect.left + 5, clientY: targetRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).not.toBeNull();

    let scroller: HTMLElement | null = handle.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    scroller!.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("a window blur mid-drag discards the fill", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const targetRect = fillCells()[1 + 4 * fillColumns.length]!.getBoundingClientRect();

    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: targetRect.left + 5, clientY: targetRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).not.toBeNull();

    window.dispatchEvent(new Event("blur"));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("pulses exactly the written cells after a committed fill, and lifts the pulse on its own", async () => {
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    // the frozen sweep holds the pulse until the test releases it, however slow the run
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await dragHandleToRow(4); // fills the "value" column's rows 2-4 (6, 8, 10)

      const flashed = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-flash]')];
      await expect.poll(() => flashed().length, { timeout: 2000 }).toBe(3);

      // exactly the written destination cells: "value" column (index 1), rows 2-4 — nothing else.
      const stride = fillColumns.length;
      const cells = fillCells();
      const expected = [cells[1 + 2 * stride]!, cells[1 + 3 * stride]!, cells[1 + 4 * stride]!];
      expect(flashed().every((c) => expected.includes(c))).toBe(true);
      // the pulse plays the body-injected fade keyframe, not a static class, and its duration is
      // consumer-configurable via --grid-flash-duration (styling-theming.mdx).
      expect(flashed()[0]!.style.animation).toContain("grid-cell-flash");
      expect(flashed()[0]!.style.animation).toContain("var(--grid-flash-duration");
      const styleTags = [...document.querySelectorAll("style")].map((s) => s.textContent ?? "");
      expect(styleTags.some((t) => t.includes("@keyframes grid-cell-flash"))).toBe(true);
      expect(styleTags.some((t) => t.includes("--grid-flash-color") && t.includes("--grid-flash-intensity"))).toBe(true);

      await vi.advanceTimersByTimeAsync(1400);
      await expect.poll(() => flashed().length, { timeout: 5000 }).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the pulse on the filled rows when a re-sort moves them", async () => {
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await selectValueColumn(2);
    // the frozen sweep keeps the pulse through the slow header clicks
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await dragHandleToRow(4);
      const flashed = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-flash]')];
      await expect.poll(() => flashed().length, { timeout: 2000 }).toBe(3);

      const labelHeader = page.getByRole("columnheader", { name: "Label" });
      await labelHeader.click();
      await labelHeader.click();

      const rowLabels = () => flashed().map((c) => c.closest('[role="row"]')!.querySelector('[data-column-id="label"]')!.textContent).sort();
      expect(rowLabels()).toEqual(["L2", "L3", "L4"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a flashed cell that scrolls out of the viewport never replays its pulse on scroll-back", async () => {
    const data = makeFillRows(30);
    data[0]!.value = 2;
    data[1]!.value = 4;
    await renderFillGrid(data);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(2);
    // the frozen sweep keeps the pulse window open, so only the viewport prune can clear the cells
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await dragHandleToRow(4);

      const flashed = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-flash]')];
      await expect.poll(() => flashed().length, { timeout: 2000 }).toBe(3);

      const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
      const scroller = (grid.closest('[class*="overflow"]') ?? grid.parentElement) as HTMLElement;
      // without the viewport prune the remounted cells would replay the animation
      scroller.scrollTop = scroller.scrollHeight;
      await expect.poll(() => document.querySelector('[data-grid-row-index="3"]'), { timeout: 2000 }).toBeNull();
      scroller.scrollTop = 0;
      await expect.poll(() => document.querySelector('[data-grid-row-index="3"]'), { timeout: 2000 }).not.toBeNull();

      expect(flashed().length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a runtime enableFill toggle hides the handle and makes mod+D a no-op, then restores both", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(4);
    data[0]!.value = 7;
    function Harness(props: { disabled: boolean }) {
      const { plugin } = useDataGridFill({ enableFill: !props.disabled });
      return (
        <DataGridProvider data={data} columns={fillColumns} getRowId={(r) => r.id} onDataChange={onDataChange} plugins={[plugin]}>
          <DataGridRoot className="h-[600px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    const tree = (disabled: boolean) => (
      <div style={{ height: 600 }}>
        <Harness disabled={disabled} />
      </div>
    );
    const view = await render(tree(false));
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await selectValueColumn(4);
    const handle = () => document.querySelector(gridAttrSelector("fillHandle"));
    expect(handle()).not.toBeNull();

    await view.rerender(tree(true));
    await vi.waitFor(() => expect(handle()).toBeNull());
    await userEvent.keyboard("{Control>}d{/Control}");
    expect(onDataChange).not.toHaveBeenCalled();

    await view.rerender(tree(false));
    await vi.waitFor(() => expect(handle()).not.toBeNull());
    await userEvent.keyboard("{Control>}d{/Control}");
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });

  it("a runtime processFill swap runs the latest callback", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(4);
    function Harness(props: { tag: string }) {
      const { plugin } = useDataGridFill({ processFill: ({ cells }) => cells.map((row) => row.map((cell) => (cell === "" ? cell : props.tag))) });
      return (
        <DataGridProvider data={data} columns={fillColumns} getRowId={(r) => r.id} onDataChange={onDataChange} plugins={[plugin]}>
          <DataGridRoot className="h-[600px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    const tree = (tag: string) => (
      <div style={{ height: 600 }}>
        <Harness tag={tag} />
      </div>
    );
    const view = await render(tree("11"));
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await selectValueColumn(4);
    await view.rerender(tree("22"));
    await userEvent.keyboard("{Control>}d{/Control}");
    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(onDataChange.mock.calls[0]![0].slice(1).map((row) => row.value)).toEqual([22, 22, 22]);
  });

  it("mod+D fills the selection's top row downward across the range", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(4);
    data[0]!.value = 7;
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(4); // rows 0-3, top row value = 7

    await userEvent.keyboard("{Control>}d{/Control}");

    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [nextData] = onDataChange.mock.calls[0]!;
    expect(nextData.map((r) => r.value)).toEqual([7, 7, 7, 7]);
  });

  it("mod+R fills the selection's left column rightward across the range", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(3);
    data[0]!.value = 10;
    data[0]!.label = "5";
    await renderFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    // select row 0 across both columns so "label" is the left column to fill rightward from
    const cells = fillCells();
    await userEvent.click(cells[0]!);
    await userEvent.keyboard("{Shift>}");
    await cells[1]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
    await userEvent.keyboard("{/Shift}");

    await userEvent.keyboard("{Control>}r{/Control}");

    expect(onDataChange).toHaveBeenCalledTimes(1);
  });

  it("gives the fill handle the corner column's pin offset when the range's corner column is pinned (no alignment drift vs core's built-in overlays)", async () => {
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;
    const pinnedColumns = defineColumns<NumRow>()([
      { id: "label", header: "Label", accessorKey: "label", type: "text", width: 120, pin: "start" },
      { id: "value", header: "Value", accessorKey: "value", type: "number", width: 100 },
    ] as const);

    function Harness() {
      const { plugin } = useDataGridFill();
      return (
        <DataGridProvider data={data} columns={pinnedColumns} getRowId={(r) => r.id} plugins={[plugin]}>
          <DataGridRoot className="h-[600px] w-[400px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    await render(
      <div style={{ height: 600, width: 400 }}>
        <Harness />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    // select just the pinned "label" column so the range's corner column IS the pinned one.
    const cells = fillCells();
    await userEvent.click(cells[0]!);
    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    expect(handle).not.toBeNull();
    expect(handle.style.insetInlineStart).toContain("--grid-pin-left-0");

    const pinnedCell = document.querySelector<HTMLElement>(`[role="gridcell"]${gridAttrSelector("pinned", "start")}`)!;
    const handleRect = handle.getBoundingClientRect();
    const cellRect = pinnedCell.getBoundingClientRect();
    // the handle's own edge must line up with the pinned cell's real screen position, not its scrolled-away track position.
    expect(Math.abs(handleRect.right - cellRect.right)).toBeLessThan(1);
  });

  it("a read-only grid renders no fill handle and no-ops the fill shortcuts (fill would be dead UI there)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(6);
    data[0]!.value = 2;
    data[1]!.value = 4;

    function Harness() {
      const { plugin } = useDataGridFill();
      return (
        <DataGridProvider data={data} columns={fillColumns} getRowId={(r) => r.id} onDataChange={onDataChange} plugins={[plugin]} readOnly>
          <DataGridRoot className="h-[600px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    await render(
      <div style={{ height: 600 }}>
        <Harness />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    // selection still works in read-only mode — the primary range exists, so the ONLY thing that
    // must not render is the handle (and the shortcuts must stay no-ops).
    await selectValueColumn(2);
    expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeNull();
    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();

    await userEvent.keyboard("{Control>}d{/Control}");
    await userEvent.keyboard("{Control>}r{/Control}");
    expect(onDataChange).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe("without the data-grid-fill add-on installed", () => {
  it("renders no fill handle, and mod+D/mod+R no-op with no console errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const data = makeFillRows(4);
    const onDataChange = mockDataChangeFn();
    await render(
      <div style={{ height: 600 }}>
        <DataGridProvider data={data} columns={fillColumns} getRowId={(r) => r.id} onDataChange={onDataChange}>
          <DataGridRoot className="h-[600px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const cells = fillCells();
    await userEvent.click(cells[1]!);
    await userEvent.keyboard("{Shift>}");
    await cells[1 + fillColumns.length]!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }),
    );
    await userEvent.keyboard("{/Shift}");

    expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeNull();
    expect(document.querySelector(gridAttrSelector("fillPreview"))).toBeNull();

    await userEvent.keyboard("{Control>}d{/Control}");
    await userEvent.keyboard("{Control>}r{/Control}");

    expect(onDataChange).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

/** Simulated schema latency inside the mock, awaited by the code under test. */
function mockLatency(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const frames = (count: number) => Array.from({ length: count }).reduce<Promise<unknown>>((chain) => chain.then(() => new Promise((resolve) => requestAnimationFrame(resolve))), Promise.resolve());

let validated = 0;

// a test sets this to keep the schema pending until it releases it
let schemaHold: Promise<void> | null = null;

/** Async Standard Schema over the value column: rejects anything above 100, otherwise negates. */
const asyncValueSchema = {
  "~standard": {
    version: 1,
    vendor: "mock",
    validate: async (value: unknown) => {
      await (schemaHold ?? mockLatency(30));
      validated++;
      return typeof value === "number" && value > 100 ? { issues: [{ message: "too big" }] } : { value: -(value as number) };
    },
  },
};

const asyncFillColumns = defineColumns<NumRow>()([
  { id: "label", header: "Label", accessorKey: "label", type: "text", width: 120 },
  { id: "value", header: "Value", accessorKey: "value", type: "number", width: 100, validate: asyncValueSchema as never },
] as const);

function renderAsyncFillGrid(data: NumRow[], onDataChange: ReturnType<typeof mockDataChangeFn>) {
  function Harness() {
    const { plugin } = useDataGridFill();
    return (
      <DataGridProvider data={data} columns={asyncFillColumns} getRowId={(r) => r.id} onDataChange={onDataChange} plugins={[plugin]}>
        <DataGridRoot className="h-[600px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  return render(
    <div style={{ height: 600 }}>
      <Harness />
    </div>,
  );
}

describe("data-grid-fill with an async schema", () => {
  it("mod+D holds the batch, then commits the transformed values in ONE onDataChange", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(4);
    data[0]!.value = 7;
    await renderAsyncFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(4);
    const held = Promise.withResolvers<void>();
    schemaHold = held.promise;
    await userEvent.keyboard("{Control>}d{/Control}");

    await frames(3);
    expect(onDataChange).not.toHaveBeenCalled(); // held while the schema resolves
    schemaHold = null;
    held.resolve();

    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    const [nextData] = onDataChange.mock.calls[0]!;
    expect(nextData.map((r) => r.value)).toEqual([7, -7, -7, -7]);
  });

  it("a fill whose every cell is rejected commits nothing", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(3);
    data[0]!.value = 500; // above the schema's limit
    await renderAsyncFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(3);
    validated = 0;
    await userEvent.keyboard("{Control>}d{/Control}");

    await vi.waitFor(() => expect(validated).toBeGreaterThan(0));
    await frames(3);
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("the held batch only pulses the cells that actually landed", async () => {
    const onDataChange = mockDataChangeFn();
    const data = makeFillRows(4);
    data[0]!.value = 7;
    await renderAsyncFillGrid(data, onDataChange);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await selectValueColumn(4);
    await userEvent.keyboard("{Control>}d{/Control}");

    await vi.waitFor(() => expect(onDataChange).toHaveBeenCalledTimes(1));
    const flashed = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-flash]')];
    // the pulse starts at the LATE commit (after the schema resolved), covering the 3 landed cells.
    await expect.poll(() => flashed().length, { timeout: 2000 }).toBe(3);
    await expect.poll(() => flashed().length, { timeout: 5000 }).toBe(0);
  });
});

describe("data-grid-fill after a scroll beyond the origin rebase", () => {
  const nextFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  async function selectValueRows(first: number, last: number) {
    await userEvent.click(cellAt(first, "value"));
    await userEvent.keyboard("{Shift>}");
    cellAt(last, "value").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
    await userEvent.keyboard("{/Shift}");
  }

  it("places the fill handle and the drag preview on the right cells at 600 rows deep, and again back at the top", async () => {
    await renderFillGrid(makeFillRows(2000));
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const rowHeight = firstRowHeight();

    await scrollByTicks(600, rowHeight);
    expect(originRebased()).toBe(true);
    await selectValueRows(603, 604);

    const handle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    expect(handle).not.toBeNull();
    const corner = cellAt(604, "value").getBoundingClientRect();
    const handleRect = handle.getBoundingClientRect();
    expect(Math.abs(handleRect.right - corner.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(handleRect.bottom - corner.bottom)).toBeLessThanOrEqual(1);

    const target = cellAt(608, "value").getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: target.left + 5, clientY: target.top + 5 }));
    await nextFrames();
    const preview = document.querySelector(gridAttrSelector("fillPreview"))!;
    expect(preview).not.toBeNull();
    expectEdgesWithin(preview.getBoundingClientRect(), unionRect([605, 606, 607, 608].map((row) => cellAt(row, "value"))));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await nextFrames();

    await scrollByTicks(0, rowHeight);
    await selectValueRows(2, 3);
    const topHandle = document.querySelector<HTMLElement>(gridAttrSelector("fillHandle"))!;
    const topCorner = cellAt(3, "value").getBoundingClientRect();
    expect(Math.abs(topHandle.getBoundingClientRect().bottom - topCorner.bottom)).toBeLessThanOrEqual(1);
    expect(gridElement().scrollTop).toBe(0);
  });
});
