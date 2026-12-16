import { page } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import type { StoreApi } from "zustand/vanilla";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnGroupDef, type GridDirection } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import type { DataGridStoreState } from "../store";
import { StoreProbe } from "./store-probe.test-helper";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { useDataGridFill } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-pinned-rows";
import "@/app/global.css";

type Row = { id: string; name: string; email: string; done: boolean };

const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Person ${i}`, email: `p${i}@example.com`, done: i % 2 === 0 }));

const columns = [
  { id: "name", header: "Name", accessorKey: "name" as const, width: 140 },
  { id: "email", header: "Email", accessorKey: "email" as const, width: 180 },
  { id: "done", header: "Done", accessorKey: "done" as const, type: "checkbox" as const, width: 90 },
];

const groups: ColumnGroupDef[] = [{ id: "both", header: "Both", children: ["name", "email"] }];

function center(el: Element): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function touch(target: Element | Document, type: string, point: { x: number; y: number }) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: point.x, clientY: point.y }));
}

function tapAt(target: Element, point = center(target)) {
  touch(target, "pointerdown", point);
  touch(document, "pointerup", point);
}

const nextFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const cellAt = (row: number, columnId: string) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 3}"] [role="gridcell"][data-column-id="${columnId}"]`)!;
const markerAt = (row: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 3}"] ${gridAttrSelector("markerCell")}`)!;
const headerOf = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')].find((h) => h.textContent?.trim() === text)!;

async function renderTouchGrid(rowMarkers: "number" | "checkbox" = "number") {
  let api!: StoreApi<DataGridStoreState>;
  await render(
    <div style={{ height: 400, width: 700 }}>
      <DataGridProvider data={rows} columns={columns} columnGroups={groups} getRowId={(r) => r.id} rowMarkers={rowMarkers} headerClickBehavior="select">
        <StoreProbe onReady={(a) => (api = a)} />
        <DataGridRoot className="h-[380px] w-[680px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  return () => api.getState();
}

describe("touch on markers, headers, and checkbox cells", () => {
  it("a marker tap selects the row; a pan over the markers selects nothing", async () => {
    const state = await renderTouchGrid();
    const start = center(markerAt(4));
    touch(markerAt(4), "pointerdown", start);
    touch(document, "pointermove", { x: start.x, y: start.y - 60 });
    touch(document, "pointercancel", { x: start.x, y: start.y - 60 });
    await nextFrames();
    expect(state().selection.rows.length).toBe(0);
    tapAt(markerAt(4));
    await nextFrames();
    expect(state().selection.rows.toArray()).toEqual([4]);
  });

  it("a pan over the marker checkboxes selects nothing; a tap on one toggles its row", async () => {
    const state = await renderTouchGrid("checkbox");
    const checkboxAt = (row: number) => markerAt(row).querySelector<HTMLElement>(gridAttrSelector("markerCheckbox"))!;
    const start = center(checkboxAt(6));
    touch(checkboxAt(6), "pointerdown", start);
    for (const dy of [-30, -60, -90]) {
      touch(document, "pointermove", { x: start.x, y: start.y + dy });
      await nextFrames();
    }
    expect(state().selection.rows.length).toBe(0);
    touch(document, "pointercancel", { x: start.x, y: start.y - 90 });
    await nextFrames();
    expect(state().selection.rows.length).toBe(0);
    tapAt(checkboxAt(2));
    checkboxAt(2).click();
    await vi.waitFor(() => expect(state().selection.rows.toArray()).toEqual([2]));
  });

  it("a header tap selects its column and a group header tap selects the group's columns", async () => {
    const state = await renderTouchGrid();
    tapAt(headerOf("Email"));
    await nextFrames();
    expect(state().selection.columns.toArray()).toEqual([1]);
    tapAt(headerOf("Both"));
    await nextFrames();
    expect(state().selection.columns.toArray()).toEqual([0, 1]);
  });

  it("a tap just outside the checkbox box still toggles the checkbox cell", async () => {
    const state = await renderTouchGrid();
    const cell = cellAt(0, "done");
    const box = cell.querySelector(gridAttrSelector("checkboxBox"))!.getBoundingClientRect();
    tapAt(cell, { x: box.right + 3, y: box.top + box.height / 2 });
    await nextFrames();
    await vi.waitFor(() => expect((state().data[0] as Row).done).toBe(false));
  });
});

describe("fill on touch", () => {
  function FillGrid() {
    const { plugin } = useDataGridFill();
    return (
      <div style={{ height: 400, width: 700 }}>
        <DataGridProvider defaultData={rows} columns={columns} getRowId={(r) => r.id} plugins={[plugin]}>
          <DataGridContextMenu>
            <DataGridRoot className="h-[380px] w-[680px]">
              <DataGridHeader />
              <DataGridBody />
            </DataGridRoot>
          </DataGridContextMenu>
        </DataGridProvider>
      </div>
    );
  }
  const plainCell = (row: number, columnId: string) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][data-column-id="${columnId}"]`)!;

  it("hides the fill handle after a tap and offers Fill down in the long-press menu", async () => {
    await render(<FillGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    tapAt(plainCell(1, "name"));
    await nextFrames();
    expect(document.querySelector(gridAttrSelector("selectionHandle"))).not.toBeNull();
    expect(document.querySelector(gridAttrSelector("fillHandle"))).toBeNull();
    const point = center(plainCell(1, "name"));
    touch(plainCell(1, "name"), "pointerdown", point);
    await expect.poll(() => document.querySelector('[role="menu"]')).not.toBeNull();
    touch(document, "pointerup", point);
    await expect.element(page.getByRole("menuitem", { name: "Fill down" })).toBeInTheDocument();
  });

  it("shows the fill handle and no fill items after a mouse press", async () => {
    await render(<FillGrid />);
    await page.elementLocator(plainCell(1, "name")).click();
    await expect.poll(() => document.querySelector(gridAttrSelector("fillHandle"))).not.toBeNull();
    await page.elementLocator(plainCell(1, "name")).click({ button: "right" });
    await expect.poll(() => document.querySelector('[role="menu"]')).not.toBeNull();
    expect(page.getByRole("menuitem", { name: "Fill down" }).query()).toBeNull();
  });
});

describe("right-to-left layout", () => {
  function RtlGrid({ pin, topRows }: { pin?: "start" | "end"; topRows?: readonly Row[] }) {
    const { plugin } = useDataGridPinnedRows({ topRows });
    const cols = pin ? columns.map((c, i) => (i < 2 ? { ...c, pin } : c)).concat([{ id: "extra", header: "Extra", accessorKey: "email" as const, width: 600 }]) : columns.concat([{ id: "extra", header: "Extra", accessorKey: "email" as const, width: 900 }]);
    return (
      <div style={{ height: 400, width: 600 }}>
        <DataGridProvider data={rows} columns={cols} getRowId={(r) => r.id} plugins={[plugin]} enableColumnReorder>
          <DataGridRoot direction={"rtl" satisfies GridDirection} className="h-[380px] w-[580px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    );
  }
  const scroller = () => document.querySelector<HTMLElement>('[role="grid"]')!;
  const scrollInline = async (left: number) => {
    scroller().scrollLeft = left;
    scroller().dispatchEvent(new Event("scroll"));
    await nextFrames();
  };

  it("anchors the start pin shadow on the pinned band's inner edge and fades it toward the left", async () => {
    await render(<RtlGrid pin="start" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await scrollInline(-200);
    const pinnedHeaders = [...document.querySelectorAll<HTMLElement>(`[role="columnheader"]${gridAttrSelector("pinned", "start")}`)];
    const bandEdge = Math.min(...pinnedHeaders.map((h) => h.getBoundingClientRect().left));
    const shadow = document.querySelector<HTMLElement>(gridAttrSelector("pinShadow", "start"))!;
    await vi.waitFor(() => expect(Math.abs(shadow.getBoundingClientRect().right - bandEdge)).toBeLessThanOrEqual(1));
    expect(getComputedStyle(shadow).backgroundImage).toContain("to left");
  });

  it("anchors the end pin shadow on the end band's inner edge and fades it toward the right", async () => {
    await render(<RtlGrid pin="end" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await scrollInline(-100);
    const pinnedHeaders = [...document.querySelectorAll<HTMLElement>(`[role="columnheader"]${gridAttrSelector("pinned", "end")}`)];
    expect(pinnedHeaders).toHaveLength(2);
    const bandEdge = Math.max(...pinnedHeaders.map((h) => h.getBoundingClientRect().right));
    const shadow = document.querySelector<HTMLElement>(gridAttrSelector("pinShadow", "end"))!;
    await vi.waitFor(() => expect(Math.abs(shadow.getBoundingClientRect().left - bandEdge)).toBeLessThanOrEqual(1));
    expect(getComputedStyle(shadow).backgroundImage).toContain("to right");
  });

  it("puts the touch selection handles at the tapped cell's top-right and bottom-left corners", async () => {
    await render(<RtlGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = document.querySelector<HTMLElement>('[role="row"][aria-rowindex="3"] [role="gridcell"][data-column-id="email"]')!;
    tapAt(cell);
    await nextFrames();
    const rect = cell.getBoundingClientRect();
    const handle = (corner: "start" | "end") => center(document.querySelector(`${gridAttrSelector("selectionHandle")}[data-grid-selection-handle="${corner}"]`)!);
    await vi.waitFor(() => {
      expect(Math.abs(handle("end").x - rect.left)).toBeLessThan(2);
      expect(Math.abs(handle("end").y - rect.bottom)).toBeLessThan(2);
    });
    expect(Math.abs(handle("start").x - rect.right)).toBeLessThan(2);
    expect(Math.abs(handle("start").y - rect.top)).toBeLessThan(2);
  });

  it("keeps a pinned top row in line with the body columns after a sideways scroll", async () => {
    await render(<RtlGrid topRows={[rows[0]!]} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await scrollInline(-200);
    const bodyCell = [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="email"]')].find((cell) => !cell.closest(gridAttrSelector("pinnedRowBand")))!;
    const pinnedCell = document.querySelector<HTMLElement>(`${gridAttrSelector("pinnedRowBand")} [role="gridcell"][data-column-id="email"]`)!;
    await vi.waitFor(() => expect(Math.abs(pinnedCell.getBoundingClientRect().left - bodyCell.getBoundingClientRect().left)).toBeLessThanOrEqual(1));
  });

  it("drops a dragged column before a header when released on that header's right half", async () => {
    await page.viewport(1280, 800);
    await render(<RtlGrid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headerIds = () => [...document.querySelectorAll('[role="columnheader"]')].map((h) => h.getAttribute("data-column-id"));
    const grip = document.querySelector<HTMLElement>(`[role="columnheader"][data-column-id="done"] ${gridAttrSelector("columnReorderHandle")}`)!;
    const target = document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="name"]')!.getBoundingClientRect();
    touch(grip, "pointerdown", center(document.querySelector('[role="columnheader"][data-column-id="done"]')!));
    const drop = { x: target.right - 10, y: target.top + target.height / 2 };
    for (let i = 0; i < 3; i++) {
      touch(document, "pointermove", drop);
      await nextFrames();
    }
    touch(document, "pointermove", { x: drop.x - 1, y: drop.y });
    touch(document, "pointerup", drop);
    await nextFrames();
    expect(headerIds().slice(0, 3)).toEqual(["done", "name", "email"]);
  });
});

describe("row reorder grip on touch", () => {
  it("keeps the browser from panning on the grip and reorders the rows with a touch drag", async () => {
    await render(
      <div style={{ height: 400, width: 700 }}>
        <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} rowMarkers="reorder">
          <DataGridRoot className="h-[380px] w-[680px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const names = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((c) => c.textContent);
    const grip = document.querySelector<HTMLElement>(`[aria-rowindex="2"] ${gridAttrSelector("reorderHandle")}`)!;
    expect(getComputedStyle(grip).touchAction).toBe("none");
    const target = document.querySelector<HTMLElement>('[role="row"][aria-rowindex="5"]')!.getBoundingClientRect();
    const start = center(grip);
    touch(grip, "pointerdown", start);
    for (let i = 1; i <= 3; i++) {
      touch(document, "pointermove", { x: start.x, y: start.y + ((target.bottom - 5 - start.y) * i) / 3 });
      await nextFrames();
    }
    touch(document, "pointerup", { x: start.x, y: target.bottom - 5 });
    await expect.poll(() => names().slice(0, 4)).toEqual(["Person 1", "Person 2", "Person 3", "Person 0"]);
  });
});
