import { cdp } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import { DataGridHeaderFilter } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { useDataGridComments, type CellComment } from "@/registry/default/blocks/data-grid-comments/data-grid-comments";
import "@/app/global.css";
import { hasCdp } from "./engine.test-helper";

// Touch emulation leaves Linux Chromium at `hover: none` for the rest of the page, so this file runs in its own project

type Row = { id: string; name: string; city: string; age: number };

const rows: Row[] = Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, name: `Person ${i}`, city: i % 2 ? "Berlin" : "Bonn", age: 20 + (i % 50) }));

const columns = defineColumns<Row>()([
  { id: "id", header: "ID", accessorKey: "id", width: 100 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 180 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
] as const);

const headerEl = (columnId: string) => document.querySelector<HTMLElement>(`[role="columnheader"][data-column-id="${columnId}"]`)!;

function center(el: Element): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function touch(target: Element | Document, type: string, point: { x: number; y: number }) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: point.x, clientY: point.y }));
}

const nextFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function CommentsGrid({ comments }: { comments: CellComment[] }) {
  const { plugin } = useDataGridComments({ currentUser: { id: "alice", name: "Alice" }, defaultComments: comments });
  return (
    <div style={{ height: 300 }}>
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} plugins={[plugin]}>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}

// CDP emulation exists only in Chromium
describe.skipIf(!hasCdp)("under a coarse pointer", () => {
  beforeEach(async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    expect(matchMedia("(pointer: coarse)").matches).toBe(true);
  });

  afterEach(async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  it("gives the column resize handle a hit area of at least 24 px and resizes with a touch drag", async () => {
    await render(
      <div style={{ height: 360, width: 700 }}>
        <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-90 w-175" />
      </div>,
    );
    const header = headerEl("name");
    const handle = header.querySelector<HTMLElement>("[data-grid-resize-handle]")!;
    const rect = handle.getBoundingClientRect();
    expect(rect.width).toBeGreaterThanOrEqual(24);
    expect(rect.height).toBeGreaterThanOrEqual(24);
    const headerRect = header.getBoundingClientRect();
    expect(document.elementFromPoint(headerRect.right - 22, rect.top + rect.height / 2)).toBe(handle);
    const start = { x: headerRect.right - 12, y: rect.top + rect.height / 2 };
    const widthBefore = headerRect.width;
    touch(handle, "pointerdown", start);
    for (let i = 1; i <= 3; i++) {
      touch(document, "pointermove", { x: start.x + 20 * i, y: start.y });
      await nextFrames();
    }
    touch(document, "pointerup", { x: start.x + 60, y: start.y });
    await nextFrames();
    expect(headerEl("name").getBoundingClientRect().width).toBeGreaterThan(widthBefore + 40);
  });

  it("leaves the header menu trigger and the reorder grip outside the column resize handle", async () => {
    await render(
      <div style={{ height: 360, width: 700 }}>
        <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-90 w-175" enableColumnReorder renderHeaderMenu={({ trigger }) => trigger} />
      </div>,
    );
    const header = headerEl("name");
    const handle = header.querySelector<HTMLElement>("[data-grid-resize-handle]")!.getBoundingClientRect();
    for (const control of [header.querySelector<HTMLElement>("[data-grid-header-menu-trigger]")!, header.querySelector<HTMLElement>(gridAttrSelector("columnReorderHandle"))!]) {
      const rect = control.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(handle.left);
      const point = center(control);
      expect(control.contains(document.elementFromPoint(point.x, point.y))).toBe(true);
    }
  });

  it("gives the header filter trigger a hit area of at least 24 px", async () => {
    await render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-75" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const trigger = () => document.querySelector<HTMLElement>(`[data-column-id="city"] ${gridAttrSelector("headerFilterTrigger")}`);
    await vi.waitFor(() => expect(trigger()).toBeTruthy());
    const rect = trigger()!.getBoundingClientRect();
    expect(rect.width).toBeGreaterThanOrEqual(24);
    expect(rect.height).toBeGreaterThanOrEqual(24);
  });

  it("grows the comment marker hit area to 24 px without growing the drawn corner", async () => {
    const at = Date.UTC(2026, 0, 5, 10, 0);
    const comment: CellComment = { id: "c1", rowId: "r1", columnId: "name", text: "Check this value", author: { id: "alice", name: "Alice" }, createdAt: at, updatedAt: at, version: 1, writeId: "w0", resolved: false };
    await render(<CommentsGrid comments={[comment]} />);
    const markers = () => document.querySelectorAll<HTMLElement>(gridAttrSelector("commentMarker"));
    await expect.poll(() => markers().length).toBe(1);
    const marker = markers()[0]!;
    expect(marker.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
    expect((marker.firstElementChild as HTMLElement).getBoundingClientRect().width).toBeLessThanOrEqual(9);
  });
});
