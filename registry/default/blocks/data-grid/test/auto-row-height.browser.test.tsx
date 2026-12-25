import { page } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { detailRows } from "../detail-rows";
import { gridElement, rowAt, settle } from "./scroll-origin.test-helper";
import "@/app/global.css";

type Note = { id: string; text: string };
const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(" ");
const notes: Note[] = [
  { id: "a", text: "short" },
  { id: "b", text: words(30) },
  { id: "c", text: "short" },
];
const columns = [{ id: "text", header: "Text", accessorKey: "text" as const, width: 160, renderCell: ({ value }: { value: unknown }) => <div className="whitespace-normal py-1">{String(value)}</div> }];

const heightOf = (i: number) => rowAt(i).getBoundingClientRect().height;

async function mount(data: Note[], extra: { detail?: boolean } = {}) {
  const apiRef: { current: DataGridApi<Note> | null } = { current: null };
  await render(
    <div style={{ height: 400, width: 400 }}>
      <DataGrid
        ref={apiRef}
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        getRowHeight={(row) => (row.id === "c" ? 50 : "auto")}
        rowHeight={36}
        className="h-100 w-100"
        {...(extra.detail ? { detail: detailRows, detailHeight: 80, renderDetail: () => <p>detail</p> } : {})}
      />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return apiRef;
}

afterEach(() => cleanup());

describe('getRowHeight "auto"', () => {
  it("sizes each auto row to its cells and keeps a fixed row at its px", async () => {
    await mount(notes);
    expect(heightOf(1)).toBeGreaterThan(100);
    expect(heightOf(0)).toBe(36);
    expect(heightOf(2)).toBe(50);
    // the next row starts where the measured row ends: the geometry took the measure
    expect(rowAt(2).getBoundingClientRect().top).toBeCloseTo(rowAt(1).getBoundingClientRect().bottom, 0);
  });

  // 283 px is the frame, the header, the rows, and the bottom line of the last row, so the line decides whether the rows fill the grid
  it.each(["", "h-[283px]"])("keeps the height of a last auto row that ends at the frame of a grid with the class %j", async (height) => {
    await render(
      <div style={{ width: 400 }}>
        <DataGrid data={notes.slice(0, 2)} columns={columns} getRowId={(r) => r.id} getRowHeight={() => "auto"} rowHeight={36} className={`w-100 ${height}`} />
      </div>,
    );
    await settle();
    const heights = new Set<number>();
    let writes = 0;
    const observer = new MutationObserver((records) => (writes += records.length));
    observer.observe(gridElement(), { attributes: true, childList: true, subtree: true });
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      heights.add(heightOf(1));
    }
    observer.disconnect();
    expect([...heights]).toHaveLength(1);
    expect(writes).toBe(0);
  });

  it("measures again when the content grows and shrinks, also after a detail row opened and closed", async () => {
    const apiRef = await mount(notes, { detail: true });
    const tall = heightOf(1);
    apiRef.current!.actions.updateCells([{ rowId: "b", columnId: "text", value: words(60) }], { source: "stream" });
    await settle();
    expect(heightOf(1)).toBeGreaterThan(tall);
    apiRef.current!.actions.toggleDetail("b");
    await settle();
    apiRef.current!.actions.toggleDetail("b");
    await settle();
    apiRef.current!.actions.updateCells([{ rowId: "b", columnId: "text", value: "short" }], { source: "stream" });
    await settle();
    expect(heightOf(1)).toBe(36);
    expect(rowAt(2).getBoundingClientRect().top).toBeCloseTo(rowAt(1).getBoundingClientRect().bottom, 0);
  });

  it("keeps the top visible row still while rows above it are measured on a scroll back up", async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `r${i}`, text: words(5 + (i % 7) * 6) }));
    await mount(many);
    const grid = gridElement();
    grid.scrollTop = grid.scrollHeight;
    await settle();
    for (let step = 0; step < 6; step++) {
      const gridTop = grid.getBoundingClientRect().top;
      const top = document.elementFromPoint(grid.getBoundingClientRect().left + 20, gridTop + 60)!.closest<HTMLElement>('[role="row"]')!;
      const before = top.getBoundingClientRect().top;
      grid.scrollTop -= 200;
      await settle();
      const after = grid.querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${top.dataset["gridRowIndex"]}"]`)!.getBoundingClientRect().top;
      expect(after - before).toBeCloseTo(200, 0);
    }
  });

  it("keeps the row cut by the top edge still when it grows at rest after a scroll up", async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `r${i}`, text: words(5 + (i % 7) * 6) }));
    const apiRef = await mount(many);
    const grid = gridElement();
    grid.scrollTop = grid.scrollHeight;
    await settle();
    grid.scrollTop -= 200;
    await settle();
    const edge = grid.querySelector('[role="columnheader"]')!.getBoundingClientRect().bottom;
    const below = document.elementFromPoint(grid.getBoundingClientRect().left + 20, edge + 1)!.closest<HTMLElement>('[role="row"]')!;
    const index = Number(below.dataset["gridRowIndex"]) - 1;
    grid.scrollTop += rowAt(index).getBoundingClientRect().top - edge + 10;
    await settle(20);
    const before = rowAt(index).getBoundingClientRect().top;
    expect(before).toBeLessThan(edge);
    apiRef.current!.actions.updateCells([{ rowId: `r${index}`, columnId: "text", value: words(80) }], { source: "stream" });
    await settle();
    expect(rowAt(index).getBoundingClientRect().top).toBeCloseTo(before, 0);
  });

  // guard: a measure that resizes the row it observes in the same frame makes the browser report a ResizeObserver loop
  it("reports no ResizeObserver loop during a fast scroll down and back up", async () => {
    const errors: string[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.message);
    window.addEventListener("error", onError);
    try {
      await mount(Array.from({ length: 2000 }, (_, i) => ({ id: `r${i}`, text: words(5 + (i % 7) * 6) })));
      const grid = gridElement();
      for (const step of [900, -900]) {
        for (let tick = 0; tick < 40; tick++) {
          grid.scrollTop += step;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }
      await settle();
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(errors.filter((message) => message.includes("ResizeObserver"))).toEqual([]);
  });
});
