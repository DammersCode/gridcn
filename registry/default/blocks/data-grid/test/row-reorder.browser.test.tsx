import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { defineColumns, DataGrid, type DataGridSyncProps } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import { frames } from "./frame-wait.test-helper";
import type { DataChange } from "../types";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply (same convention as column-ux.browser.test.tsx)
import "@/app/global.css";

type Row = { id: string; name: string };

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, name: `Person ${i}` }));
}

const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 120 }] as const);

/** All rendered data rows (the header layer has role="row" too, but never the row-index attribute). */
function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[role="row"]${gridAttrSelector("rowIndex")}`)];
}

/** The row's first data cell (the marker cell is a gridcell too — exclude it). */
function dataCell(row: HTMLElement): HTMLElement {
  return row.querySelector(`[role="gridcell"]:not(${gridAttrSelector("markerCell")})`)!;
}

/** Visual top-to-bottom order of the rows, by their first data cell's text. */
function visualOrder(): string[] {
  return [...rows()]
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
    .map((r) => dataCell(r).textContent);
}

function markerCell(viewRowIndex: number): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-index="${viewRowIndex}"]`)!;
  return row.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!;
}

async function markerDrag(viewRowIndex: number, toX: number, toY: number, opts?: { steps?: number; shift?: boolean; pointerId?: number }) {
  const pointerId = opts?.pointerId ?? 1;
  // the drag handle is the reorder zone; plain modes have no drag handle element and fall back to the cell
  const from = markerCell(viewRowIndex).querySelector<HTMLElement>(gridAttrSelector("reorderHandle")) ?? markerCell(viewRowIndex);
  const rect = from.getBoundingClientRect();
  await from.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerId,
      shiftKey: opts?.shift ?? false,
      clientX: rect.left + 2,
      clientY: rect.top + rect.height / 2,
    }),
  );
  const steps = opts?.steps ?? 1;
  for (let i = 1; i <= steps; i++) {
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId, shiftKey: opts?.shift ?? false, clientX: toX, clientY: toY }));
    await new Promise((r) => requestAnimationFrame(r));
  }
  document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId, shiftKey: opts?.shift ?? false }));
  await new Promise((r) => requestAnimationFrame(r));
}

function selectedMarkerCount(): number {
  return rows().filter((r) => r.querySelector(gridAttrSelector("markerCell"))!.hasAttribute("data-row-selected")).length;
}

describe("row reorder (marker drag)", () => {
  it("dragging a marker vertically past other rows reorders the rows (DOM identity preserved)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(visualOrder()).toEqual(["Person 0", "Person 1", "Person 2", "Person 3", "Person 4", "Person 5", "Person 6", "Person 7"]);

    // the same DOM node must survive the move (rows are keyed by getRowId)
    const draggedNode = document.querySelector<HTMLElement>('[data-grid-row-index="0"]')!;

    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();
    const startX = markerCell(0).getBoundingClientRect().left + 2;

    // drop on the BOTTOM half of row 3: row 0 lands at final position 3
    await markerDrag(0, startX, targetRect.top + targetRect.height - 5, { steps: 3 });

    // poll: under parallel load one rAF does not guarantee the post-commit render has flushed
    await expect.poll(() => visualOrder(), { timeout: 2000 }).toEqual(["Person 1", "Person 2", "Person 3", "Person 0", "Person 4", "Person 5", "Person 6", "Person 7"]);
    // re-keyed in place, not remounted: the pre-drag node still owns "Person 0"
    expect(draggedNode.isConnected).toBe(true);
    expect(dataCell(draggedNode).textContent).toBe("Person 0");
  });

  it("reorders with a synthetic pointer id the browser refuses to capture", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();
    await markerDrag(0, markerCell(0).getBoundingClientRect().left + 2, targetRect.top + targetRect.height - 5, { steps: 3, pointerId: 4242 });
    await expect.poll(() => visualOrder(), { timeout: 2000 }).toEqual(["Person 1", "Person 2", "Person 3", "Person 0", "Person 4", "Person 5", "Person 6", "Person 7"]);
  });

  it("a plain click on the marker still selects the row and never reorders", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = markerCell(2);
    const markerRect = marker.getBoundingClientRect();
    marker.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: markerRect.left + 2, clientY: markerRect.top + 2 }));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, clientX: markerRect.left + 2, clientY: markerRect.top + 2 }));
    await new Promise((r) => requestAnimationFrame(r));

    await expect.poll(() => marker.hasAttribute("data-row-selected"), { timeout: 2000 }).toBe(true);
    expect(visualOrder()[0]).toBe("Person 0");
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
  });

  it("shift+drag from the grip never reorders and never selects", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();
    const startX = markerCell(0).getBoundingClientRect().left + 2;

    await markerDrag(0, startX, targetRect.top + targetRect.height - 5, { steps: 3, shift: true });

    // order must be unchanged — shift+drag never reorders regardless of movement
    expect(visualOrder()[0]).toBe("Person 0");
    expect(selectedMarkerCount()).toBe(0);
  });

  it("a drag from the checkbox glyph stays the row-select gesture (no reorder)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const checkbox = markerCell(0).querySelector(gridAttrSelector("markerCheckbox"))!;
    const checkboxRect = checkbox.getBoundingClientRect();
    const target = rows().find((r) => dataCell(r).textContent === "Person 2")!;
    const targetRect = target.getBoundingClientRect();

    await checkbox.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: checkboxRect.left + 2, clientY: checkboxRect.top + 2 }),
    );
    for (let i = 1; i <= 3; i++) {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: checkboxRect.left + 2, clientY: targetRect.top + targetRect.height / 2 }));
      await new Promise((r) => requestAnimationFrame(r));
    }
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(visualOrder()[0]).toBe("Person 0");
    await expect
      .poll(() => rows().filter((r) => r.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!.hasAttribute("data-row-selected")).length, { timeout: 2000 })
      .toBe(3);
  });

  it("shows exactly one drop indicator starting at the boundary row's edge as in 2.1, keeps the rows in place, and drops there", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const dragged = markerCell(0);
    const rect = dragged.getBoundingClientRect();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();
    const before = rows().map((row) => row.getBoundingClientRect().toJSON());

    // arm the drag by hovering the TOP half of row 3 (indicator above row 3)
    await dragged.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 2, clientY: targetRect.top + 4 }));
    await new Promise((r) => requestAnimationFrame(r));

    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);
    const indicatorRect = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    // the 2.1 bar: 2px high, starting at the boundary
    expect(indicatorRect.height).toBe(2);
    expect(Math.abs(indicatorRect.top - targetRect.top)).toBeLessThanOrEqual(0.5);
    expect(document.querySelector(gridAttrSelector("dropIndicator"))).toHaveAttribute("aria-hidden", "true");
    expect(rows().map((row) => row.getBoundingClientRect().toJSON())).toEqual(before);

    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
    await expect.poll(visualOrder).toEqual(["Person 1", "Person 2", "Person 0", "Person 3", "Person 4", "Person 5", "Person 6", "Person 7"]);
  });

  it.each([
    ["before the first row", 3, "Person 0", "before"],
    ["after the last row", 0, "Person 3", "after"],
  ] as const)("keeps the line inside the rows %s", async (_name, from, targetName, edge) => {
    await render(<DataGrid data={makeRows(4)} columns={columns} getRowId={(r) => r.id} className="h-[300px]" rowMarkers="reorder" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const target = rows().find((r) => dataCell(r).textContent === targetName)!.getBoundingClientRect();
    const y = edge === "before" ? target.top + 3 : target.bottom - 3;
    const handle = markerCell(from).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
    const start = handle.getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: start.left + 2, clientY: start.top + start.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: start.left + 2, clientY: y }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);
    const line = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    expect(line.height).toBe(2);
    expect(line.top).toBeGreaterThanOrEqual(target.top - 0.5);
    expect(line.bottom).toBeLessThanOrEqual(target.bottom + 0.5);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
  });

  it("keeps the line below the sticky header before the top row of a scrolled view", async () => {
    await render(<DataGrid data={makeRows(40)} columns={columns} getRowId={(r) => r.id} className="h-[300px]" rowMarkers="reorder" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const rowHeight = rows()[0]!.getBoundingClientRect().height;
    grid.scrollTop = 5 * rowHeight;
    await expect.poll(() => rows().some((r) => dataCell(r).textContent === "Person 8")).toBe(true);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const headerBottom = document.querySelector('[role="columnheader"]')!.getBoundingClientRect().bottom;
    const top = rows().find((r) => dataCell(r).textContent === "Person 5")!.getBoundingClientRect();
    expect(Math.abs(top.top - headerBottom)).toBeLessThanOrEqual(1);
    const handle = markerCell(8).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
    const start = handle.getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: start.left + 2, clientY: start.top + start.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: start.left + 2, clientY: top.top + top.height / 2 - 2 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);
    const line = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    expect(line.top).toBeGreaterThanOrEqual(headerBottom - 0.5);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
  });

  it("keeps the line below a pinned-top band before the first scrollable row", async () => {
    function Pinned() {
      const { plugin } = useDataGridPinnedRows({ topRows: [{ id: "total", name: "Total" }] });
      return <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[300px]" rowMarkers="reorder" plugins={[plugin]} />;
    }
    await render(<Pinned />);
    await expect.element(page.getByText("Total")).toBeInTheDocument();
    const band = page.getByText("Total").element().closest<HTMLElement>('[role="row"]')!.getBoundingClientRect();
    const first = rows().find((r) => dataCell(r).textContent === "Person 0")!.getBoundingClientRect();
    const handle = markerCell(3).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
    const start = handle.getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: start.left + 2, clientY: start.top + start.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: start.left + 2, clientY: first.top + 4 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);
    const line = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    expect(line.top).toBeGreaterThanOrEqual(band.bottom - 0.5);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
  });

  it("a plain marker mode leaves a marker drag as pure row selection", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();
    const startX = markerCell(0).getBoundingClientRect().left + 2;

    await markerDrag(0, startX, targetRect.top + targetRect.height - 5, { steps: 3 });

    expect(visualOrder()[0]).toBe("Person 0");
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
  });

  it("renders a grip handle with an a11y label in reorder mode and announces the move", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const marker = markerCell(0);
    expect(marker.querySelector(gridAttrSelector("reorderHandle"))).not.toBeNull();
    expect(marker).toHaveAttribute("aria-label", "Reorder row 1");

    const target = rows().find((r) => dataCell(r).textContent === "Person 2")!;
    const targetRect = target.getBoundingClientRect();
    const startX = marker.getBoundingClientRect().left + 2;
    await markerDrag(0, startX, targetRect.top + targetRect.height - 5, { steps: 3 });

    // row 1 (1-based) dropped onto row 3's bottom half lands at final position 3
    await expect.poll(() => visualOrder()[0], { timeout: 2000 }).toBe("Person 1");
    await expect
      .poll(() => [...document.querySelectorAll('[role="status"]')].find((el) => el.textContent?.includes("moved to position"))?.textContent, { timeout: 2000 })
      .toBe("Row 1 moved to position 3 of 8");
  });

  // Plain selection modes never arm the reorder gesture, even past the 5px threshold.
  it("a plain marker drag in 'both' mode stays the row-select gesture (no reorder, no indicator)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="both" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();
    const startX = markerCell(0).getBoundingClientRect().left + 2;

    await markerDrag(0, startX, targetRect.top + targetRect.height - 5, { steps: 3 });

    expect(visualOrder()[0]).toBe("Person 0");
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
    await expect
      .poll(() => rows().filter((r) => r.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!.hasAttribute("data-row-selected")).length, { timeout: 2000 })
      .toBe(4);
  });

  it("'reorder-number' renders the grip plus the row number and reorders on a plain drag", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = markerCell(0);
    expect(marker.querySelector(gridAttrSelector("reorderHandle"))).not.toBeNull();
    expect(marker.querySelector(gridAttrSelector("markerNumber"))?.textContent).toBe("1");

    const target = rows().find((r) => dataCell(r).textContent === "Person 2")!;
    const targetRect = target.getBoundingClientRect();
    const startX = marker.getBoundingClientRect().left + 2;
    await markerDrag(0, startX, targetRect.top + targetRect.height - 5, { steps: 3 });

    await expect.poll(() => visualOrder()[0], { timeout: 2000 }).toBe("Person 1");
  });

  // Zone model: the press location decides the gesture. In the reorder family the number is a
  // pure row-select surface — a vertical drag across several rows must never reorder.
  it("a drag from the number zone of 'reorder-both' stays the row-select gesture (no reorder, no indicator)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-both" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const number = markerCell(0).querySelector<HTMLElement>(gridAttrSelector("markerNumber"))!;
    const numberRect = number.getBoundingClientRect();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();

    await number.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: numberRect.left + 1, clientY: numberRect.top + 2 }));
    for (let i = 1; i <= 3; i++) {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: numberRect.left + 1, clientY: targetRect.top + targetRect.height / 2 }));
      await new Promise((r) => requestAnimationFrame(r));
    }
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(visualOrder()[0]).toBe("Person 0");
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
    await expect
      .poll(() => rows().filter((r) => r.querySelector<HTMLElement>(gridAttrSelector("markerCell"))!.hasAttribute("data-row-selected")).length, { timeout: 2000 })
      .toBe(4);
  });

  it("a grip drag in 'reorder-checkbox' reorders and leaves the selection as it was", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(selectedMarkerCount()).toBe(0);
    await markerDrag(0, markerCell(0).getBoundingClientRect().left + 2, rows().find((r) => dataCell(r).textContent === "Person 3")!.getBoundingClientRect().bottom - 5, { steps: 3 });
    await expect.poll(() => visualOrder(), { timeout: 2000 }).toEqual(["Person 1", "Person 2", "Person 3", "Person 0", "Person 4", "Person 5", "Person 6", "Person 7"]);
    expect(selectedMarkerCount()).toBe(0);
  });

  it("a stationary press on the grip leaves selection and checkbox untouched", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await markerDrag(2, 0, 0, { steps: 0 });
    expect(selectedMarkerCount()).toBe(0);
    expect(visualOrder()[0]).toBe("Person 0");
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
  });

  for (const mode of ["reorder", "reorder-number", "reorder-checkbox", "reorder-both"] as const) {
    it(`'${mode}': the whole grip icon area (center and ±6px) is a grab handle that reorders without selecting`, async () => {
      for (const dx of [-6, 0, 6]) {
        const view = await render(
          <div style={{ height: 400 }}>
            <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers={mode} />
          </div>,
        );
        await expect.element(page.getByRole("grid")).toBeInTheDocument();
        const cell = markerCell(0);
        const grip = cell.querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
        const gripRect = grip.getBoundingClientRect();
        const x = gripRect.left + gripRect.width / 2 + dx;
        const y = gripRect.top + gripRect.height / 2;
        const hit = document.elementFromPoint(x, y)!;
        expect(grip.contains(hit)).toBe(true);
        expect(getComputedStyle(hit).cursor).toBe("grab");

        const targetRect = rows().find((r) => dataCell(r).textContent === "Person 3")!.getBoundingClientRect();
        hit.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
        for (let i = 0; i < 3; i++) {
          document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x, clientY: targetRect.bottom - 5 }));
          await new Promise((r) => requestAnimationFrame(r));
        }
        document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
        await new Promise((r) => requestAnimationFrame(r));

        await expect.poll(() => visualOrder().indexOf("Person 0"), { timeout: 2000 }).toBe(3);
        expect(selectedMarkerCount()).toBe(0);
        await view.unmount();
      }
    });
  }

  it("a grip drag keeps an existing selection mapped by row id", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    markerCell(5).querySelector<HTMLElement>(gridAttrSelector("markerCheckbox"))!.click();
    await expect.poll(() => selectedMarkerCount(), { timeout: 2000 }).toBe(1);
    await markerDrag(0, markerCell(0).getBoundingClientRect().left + 2, rows().find((r) => dataCell(r).textContent === "Person 3")!.getBoundingClientRect().bottom - 5, { steps: 3 });
    await expect.poll(() => visualOrder().indexOf("Person 0"), { timeout: 2000 }).toBe(3);
    const selected = rows().filter((r) => r.querySelector(gridAttrSelector("markerCell"))!.hasAttribute("data-row-selected"));
    expect(selected.map((r) => dataCell(r).textContent)).toEqual(["Person 5"]);
  });

  describe("multi-row drag", () => {
    async function renderChecked(checkedRows: number[]) {
      await render(
        <div style={{ height: 400 }}>
          <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-checkbox" />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      for (const row of checkedRows) markerCell(row).querySelector<HTMLElement>(gridAttrSelector("markerCheckbox"))!.click();
      await expect.poll(() => selectedMarkerCount(), { timeout: 2000 }).toBe(checkedRows.length);
    }

    function bottomOf(label: string): number {
      return rows().find((r) => dataCell(r).textContent === label)!.getBoundingClientRect().bottom - 5;
    }

    function selectedLabels(): string[] {
      return rows()
        .filter((r) => r.querySelector(gridAttrSelector("markerCell"))!.hasAttribute("data-row-selected"))
        .map((r) => dataCell(r).textContent);
    }

    function draggedMarkerCount(): number {
      return document.querySelectorAll(`${gridAttrSelector("markerCell")}[data-dragging]`).length;
    }

    function pressGrip(viewRow: number) {
      const rect = markerCell(viewRow).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!.getBoundingClientRect();
      const x = rect.left + 2;
      markerCell(viewRow)
        .querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!
        .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: rect.top + 3 }));
      return x;
    }

    it("dragging a checked row moves every checked row as a block", async () => {
      await renderChecked([1, 2, 3]);
      await markerDrag(2, markerCell(2).getBoundingClientRect().left + 2, bottomOf("Person 6"), { steps: 3 });
      await expect
        .poll(() => visualOrder(), { timeout: 2000 })
        .toEqual(["Person 0", "Person 4", "Person 5", "Person 6", "Person 1", "Person 2", "Person 3", "Person 7"]);
      expect(selectedLabels()).toEqual(["Person 1", "Person 2", "Person 3"]);
    });

    it("closes the gaps of a disjoint selection into one block", async () => {
      await renderChecked([1, 3, 5]);
      await markerDrag(3, markerCell(3).getBoundingClientRect().left + 2, bottomOf("Person 7"), { steps: 3 });
      await expect
        .poll(() => visualOrder(), { timeout: 2000 })
        .toEqual(["Person 0", "Person 2", "Person 4", "Person 6", "Person 7", "Person 1", "Person 3", "Person 5"]);
    });

    it("a press on an unchecked row drags that row alone and keeps the checks", async () => {
      await renderChecked([1, 2]);
      const top = rows().find((r) => dataCell(r).textContent === "Person 0")!.getBoundingClientRect().top + 3;
      await markerDrag(6, markerCell(6).getBoundingClientRect().left + 2, top, { steps: 3 });
      await expect
        .poll(() => visualOrder(), { timeout: 2000 })
        .toEqual(["Person 6", "Person 0", "Person 1", "Person 2", "Person 3", "Person 4", "Person 5", "Person 7"]);
      expect(selectedLabels()).toEqual(["Person 1", "Person 2"]);
    });

    it("dims every dragged row and announces the batch", async () => {
      await renderChecked([1, 2, 3]);
      const x = pressGrip(2);
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x, clientY: bottomOf("Person 6") }));
      await expect.poll(draggedMarkerCount, { timeout: 2000 }).toBe(3);
      document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
      await expect.poll(() => document.querySelector('[role="status"]')?.textContent, { timeout: 2000 }).toBe("3 rows moved to position 5 of 8");
      await expect.poll(draggedMarkerCount, { timeout: 2000 }).toBe(0);
    });

    it("a cancelled pointer ends a multi-row drag without moving anything", async () => {
      await renderChecked([1, 2, 3]);
      const x = pressGrip(2);
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x, clientY: bottomOf("Person 6") }));
      await expect.poll(draggedMarkerCount, { timeout: 2000 }).toBe(3);
      document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
      await expect.poll(draggedMarkerCount, { timeout: 2000 }).toBe(0);
      expect(visualOrder().slice(0, 2)).toEqual(["Person 0", "Person 1"]);
      expect(selectedLabels()).toEqual(["Person 1", "Person 2", "Person 3"]);
    });
  });

  describe("keyboard move", () => {
    const moveDown = "{Shift>}{Alt>}{PageDown}{/Alt}{/Shift}";
    const moveUp = "{Shift>}{Alt>}{PageUp}{/Alt}{/Shift}";

    async function renderGrid(props: { rowMarkers?: "reorder-checkbox" | "checkbox"; readOnly?: boolean; onDataChange?: (data: readonly Row[], change: DataChange<Row>) => void } = {}) {
      await render(
        <div style={{ height: 400 }}>
          <DataGrid
            data={makeRows(8)}
            columns={columns}
            getRowId={(r) => r.id}
            className="h-[400px]"
            rowMarkers={props.rowMarkers ?? "reorder-checkbox"}
            readOnly={props.readOnly}
            onDataChange={props.onDataChange}
          />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
    }

    function clickCell(label: string) {
      return userEvent.click(rows().find((r) => dataCell(r).textContent === label)!.querySelector(`[role="gridcell"]:not(${gridAttrSelector("markerCell")})`)!);
    }

    it("moves the active row down and up one slot, announcing each move", async () => {
      await renderGrid();
      await clickCell("Person 2");
      await userEvent.keyboard(moveDown);
      await expect.poll(() => visualOrder().slice(0, 4), { timeout: 2000 }).toEqual(["Person 0", "Person 1", "Person 3", "Person 2"]);
      await expect.poll(() => document.querySelector('[role="status"]')?.textContent, { timeout: 2000 }).toBe("Row 3 moved to position 4 of 8");
      await userEvent.keyboard(moveUp);
      await expect.poll(() => visualOrder().slice(0, 4), { timeout: 2000 }).toEqual(["Person 0", "Person 1", "Person 2", "Person 3"]);
    });

    it("moves every checked row and keeps the gaps", async () => {
      await renderGrid();
      await clickCell("Person 5");
      markerCell(1).querySelector<HTMLElement>(gridAttrSelector("markerCheckbox"))!.click();
      markerCell(3).querySelector<HTMLElement>(gridAttrSelector("markerCheckbox"))!.click();
      await expect.poll(() => selectedMarkerCount(), { timeout: 2000 }).toBe(3);
      await userEvent.keyboard(moveDown);
      await expect
        .poll(() => visualOrder(), { timeout: 2000 })
        .toEqual(["Person 0", "Person 2", "Person 1", "Person 4", "Person 3", "Person 5", "Person 6", "Person 7"]);
    });

    it("does nothing at the edge", async () => {
      const onDataChange = vi.fn();
      await renderGrid({ onDataChange });
      await clickCell("Person 0");
      await userEvent.keyboard(moveUp);
      expect(onDataChange).not.toHaveBeenCalled();
      expect(visualOrder()[0]).toBe("Person 0");
    });

    it("is inert in a readOnly grid", async () => {
      const onDataChange = vi.fn();
      await renderGrid({ readOnly: true, onDataChange });
      await clickCell("Person 2");
      await userEvent.keyboard(moveDown);
      expect(onDataChange).not.toHaveBeenCalled();
    });

    it("is inert without the reorder markers", async () => {
      const onDataChange = vi.fn();
      await renderGrid({ rowMarkers: "checkbox", onDataChange });
      await clickCell("Person 2");
      await userEvent.keyboard(moveDown);
      expect(onDataChange).not.toHaveBeenCalled();
    });

    it("one undo-able change per press", async () => {
      const changes: DataChange<Row>[] = [];
      await renderGrid({ onDataChange: (_, change) => void changes.push(change) });
      await clickCell("Person 2");
      await userEvent.keyboard(moveDown + moveDown);
      await expect.poll(() => changes.length, { timeout: 2000 }).toBe(2);
      expect(changes.map((change) => change.ops.length)).toEqual([1, 1]);
    });
  });

  it("the checkbox hit area stays out of the grip zone", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder-checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grip = markerCell(0).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!.getBoundingClientRect();
    const box = markerCell(0).querySelector<HTMLElement>(gridAttrSelector("markerCheckbox"))!.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(grip.right);
    const justRight = document.elementFromPoint(grip.right + 1, grip.top + grip.height / 2)!;
    expect(justRight.closest(gridAttrSelector("reorderHandle"))).toBeNull();
  });

  it("auto-scrolls the grid while the drag pointer sits in a viewport edge zone", { timeout: 20_000 }, async () => {
    await render(
      <div style={{ height: 200 }}>
        <DataGrid data={makeRows(200)} columns={columns} getRowId={(r) => r.id} className="h-50" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const scrollTopBefore = grid.scrollTop;
    const marker = markerCell(3);
    const rect = marker.getBoundingClientRect();
    const gridRect = grid.getBoundingClientRect();

    await marker.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height + 8 }));
    await new Promise((r) => requestAnimationFrame(r));
    // park the pointer in the bottom auto-scroll zone (24px from the edge) and hold it there
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 2, clientY: gridRect.bottom - 12 }));
    // the rAF auto-scroll loop keeps running while the pointer is parked in the edge zone, so
    // polling observes it even under heavy parallel load where frames can be starved
    await expect.poll(() => grid.scrollTop, { timeout: 15_000 }).toBeGreaterThan(scrollTopBefore);
    // hold a moment longer so the window and the re-hit boundary track the scrolled content —
    // releasing on the very first scrolled frame would drop on a stale (or null) overRow
    await frames(30);

    // the indicator tracked the scrolling content, so the release drops well past the start row
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(() => visualOrder().indexOf("Person 3"), { timeout: 2000 }).toBeGreaterThan(3);
  });

  it("Escape cancels the drag in flight: no reorder, no indicator", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const dragged = markerCell(0);
    const rect = dragged.getBoundingClientRect();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();

    await dragged.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 2, clientY: targetRect.top + 4 }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
    expect(visualOrder()[0]).toBe("Person 0");
  });

  it("a cancelled pointer (pointercancel) ends the drag in flight without reordering", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="reorder" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const dragged = markerCell(0);
    const rect = dragged.getBoundingClientRect();
    const target = rows().find((r) => dataCell(r).textContent === "Person 3")!;
    const targetRect = target.getBoundingClientRect();

    await dragged.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 2, clientY: targetRect.top + 4 }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);

    document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
    expect(visualOrder()[0]).toBe("Person 0");
  });
});

describe("drag handle while a move is blocked", () => {
  const cases: [string, Partial<Pick<DataGridSyncProps<Row>, "sortMode" | "sortState" | "filterMode" | "filterState">>, boolean][] = [
    ["a client sort", { sortState: [{ columnId: "name", direction: "asc" }] }, true],
    ["a server sort", { sortMode: "server", sortState: [{ columnId: "name", direction: "asc" }] }, true],
    ["a server filter", { filterMode: "server", filterState: [{ columnId: "name", operator: "contains", value: "Person" }] }, false],
    ["no sort and no filter", {}, false],
  ];
  it.each(cases)("under %s, the handle is disabled: %s", async (_name, props, disabled) => {
    await render(<DataGrid data={makeRows(4)} columns={columns} getRowId={(r) => r.id} className="h-[300px]" rowMarkers="reorder" {...props} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const handle = markerCell(0).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
    expect(handle.getAttribute("aria-disabled")).toBe(disabled ? "true" : null);
    expect(handle.getAttribute("title")).toBe(disabled ? "Rows cannot be moved while a sort, filter, or grouping sets the order" : null);

    const start = handle.getBoundingClientRect();
    const target = rows().find((r) => dataCell(r).textContent === "Person 2")!.getBoundingClientRect();
    await handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: start.left + 2, clientY: start.top + start.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: start.left + 2, clientY: target.top + 4 }));
    if (disabled) {
      await frames(3);
      expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
    } else {
      await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);
    }
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
  });
});

describe("row reorder over an open detail row", () => {
  it.each([
    ["before the row under the detail", "before"],
    ["after the row that owns the detail", "after"],
  ] as const)("starts the line at the boundary %s, as in 2.1", async (_name, edge) => {
    await render(<DataGrid defaultData={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[600px]" rowMarkers="reorder" detail={detailRows} renderDetail={() => <div>Detail</div>} detailHeight={120} defaultDetailExpanded={{ mode: "collapsed", ids: ["row-1"] }} />);
    await expect.element(page.getByText("Detail")).toBeInTheDocument();
    const handle = markerCell(5).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
    const start = handle.getBoundingClientRect();
    const owner = rows().find((row) => dataCell(row).textContent === "Person 1")!.getBoundingClientRect();
    const below = rows().find((row) => dataCell(row).textContent === "Person 2")!.getBoundingClientRect();
    const panel = document.querySelector<HTMLElement>(gridAttrSelector("detail"))!.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: start.left + 2, clientY: start.top + start.height / 2 }));
    const y = edge === "before" ? below.top + 4 : owner.bottom - 4;
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: start.left + 2, clientY: y }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(1);
    const line = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    // both boundaries lie at the bottom of the panel, between Person 1 with its detail and Person 2
    expect(Math.abs(below.top - panel.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(line.top - below.top)).toBeLessThanOrEqual(0.5);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length, { timeout: 2000 }).toBe(0);
  });

  it.each([0.25, 0.75])("drops after the data row of the detail when released at %s of the panel height", async (fraction) => {
    await render(
      <div style={{ height: 600 }}>
        <DataGrid defaultData={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[600px]" rowMarkers="reorder" detail={detailRows} renderDetail={() => <div>Detail</div>} detailHeight={120} defaultDetailExpanded={{ mode: "collapsed", ids: ["row-1"] }} />
      </div>,
    );
    await expect.element(page.getByText("Detail")).toBeInTheDocument();
    const handle = markerCell(5).querySelector<HTMLElement>(gridAttrSelector("reorderHandle"))!;
    const start = handle.getBoundingClientRect();
    const target = rows().find((row) => dataCell(row).textContent === "Person 3")!.getBoundingClientRect();
    const panel = document.querySelector<HTMLElement>(gridAttrSelector("detail"))!.getBoundingClientRect();
    const move = async (clientX: number, clientY: number) => {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX, clientY }));
      await new Promise((r) => requestAnimationFrame(r));
    };
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: start.left + 2, clientY: start.top + start.height / 2 }));
    // Arm over a data row first, as a real drag does, then move onto the panel.
    await move(start.left + 2, target.top + target.height / 2);
    await move(start.left + 2, panel.top + panel.height * fraction);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    await expect.poll(visualOrder).toEqual(["Person 0", "Person 1", "Person 5", "Person 2", "Person 3", "Person 4", "Person 6", "Person 7"]);
  });
});
