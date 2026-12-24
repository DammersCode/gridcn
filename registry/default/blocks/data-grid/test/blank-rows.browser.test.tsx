import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode, useState } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, type DataChange, type DataGridProviderProps } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; city: string };

const columns = [
  { id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 160 },
  { id: "city", header: "City", accessorKey: "city" as const, type: "text" as const, width: 160 },
];
const makeRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, city: "Oslo" }));

type Extra = Partial<Pick<DataGridProviderProps<Row>, "spareRow" | "rowMarkers" | "getRowHeight" | "onRenderedRowsChange">>;

let pushRow: (row: Row) => void = () => {};

function Host({ start, changes, extra, className = "h-75" }: { start: Row[]; changes: DataChange<Row>[]; extra: Extra; className?: string }) {
  const [data, setData] = useState<readonly Row[]>(start);
  pushRow = (row) => setData((prev) => [...prev, row]);
  return (
    <>
    <input aria-label="Outside" />
    <DataGridProvider
      data={data}
      columns={columns}
      getRowId={(r) => r.id}
      spareRow="grow"
      createRow={() => ({ id: crypto.randomUUID(), name: "", city: "" })}
      onDataChange={(rows, change) => {
        changes.push(change);
        setData(rows);
      }}
      {...extra}
    >
      <DataGridRoot className={className} aria-label="Sheet">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
    <button type="button" data-after-grid="">After</button>
    </>
  );
}

async function mount(rows: number, extra: Extra = {}, className?: string) {
  const changes: DataChange<Row>[] = [];
  await render(
    <StrictMode>
      <Host start={makeRows(rows)} changes={changes} extra={extra} className={className} />
    </StrictMode>,
  );
  await vi.waitFor(() => expect(layer()).toBeTruthy());
  return changes;
}

const grid = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const layer = () => document.querySelector<HTMLElement>("[data-grid-blank-rows]")!;
const cellOf = (row: number, col: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][aria-colindex="${col + 1}"]`);
const blankCount = (rows: number) => Number(grid().getAttribute("aria-rowcount")) - 1 - rows;
const rest = () => new Promise((resolve) => setTimeout(resolve, 400));
const rowHeight = () => cellOf(0, 0)!.getBoundingClientRect().height;

/** Clicks the middle of blank row `offset` in column `col`. */
async function clickBlank(offset: number, col: number, count = 1) {
  const position = { x: 160 * col + 80, y: Math.round((offset + 0.5) * rowHeight()) };
  await userEvent.click(layer(), { position, clickCount: count });
}

describe("the blank rows on screen", () => {
  it("start right after the last row and count in aria-rowcount and the scroll range", async () => {
    await mount(2, { spareRow: 3 });
    const last = cellOf(1, 0)!.getBoundingClientRect();
    const box = layer().getBoundingClientRect();
    expect(Math.abs(box.top - last.bottom)).toBeLessThan(1);
    expect(Math.abs(box.height - 3 * last.height)).toBeLessThan(1);
    expect(blankCount(2)).toBe(3);
  });

  it("a click selects the blank cell and creates nothing, and typing writes there with the rows above it", async () => {
    const changes = await mount(2);
    await clickBlank(2, 1);
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(4, 1)));
    expect(changes).toEqual([]);

    await userEvent.keyboard("Rome{Enter}");

    await vi.waitFor(() => expect(cellOf(4, 1)?.textContent).toBe("Rome"));
    expect(changes.map((change) => change.ops.length)).toEqual([3]);
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(5, 1)));
  });

  it("a double click opens the editor on the blank cell, and Escape leaves no row", async () => {
    const changes = await mount(2);
    const position = { x: 80, y: Math.round(1.5 * rowHeight()) };
    await userEvent.dblClick(layer(), { position });
    await vi.waitFor(() => expect(cellOf(3, 0)?.querySelector("input")).toBeTruthy());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(cellOf(3, 0)?.querySelector("input")).toBeNull());
    expect(changes).toEqual([]);
  });

  it("a scroll to the end adds rows once, and a scroll back to the data gives them back", async () => {
    await mount(5);
    const height = rowHeight();
    expect(blankCount(5)).toBe(50);
    grid().scrollTop = grid().scrollHeight;
    await vi.waitFor(() => expect(blankCount(5)).toBe(100));
    await rest();
    expect(blankCount(5)).toBe(100);
    grid().scrollTop = grid().scrollHeight;
    await vi.waitFor(() => expect(blankCount(5)).toBe(150));
    grid().scrollTop = 20 * height;
    await rest();
    expect(blankCount(5)).toBe(150);
    grid().scrollTop = 0;
    await vi.waitFor(() => expect(blankCount(5)).toBe(50));
  });

  it("Page Down walks through the blanks by pages and grows them", async () => {
    await mount(5);
    await userEvent.click(cellOf(0, 0)!);
    const rowOfFocus = () => Number(document.activeElement?.closest('[role="row"]')?.getAttribute("aria-rowindex")) - 2;
    const steps: number[] = [];
    for (let i = 0; i < 10; i++) {
      const before = rowOfFocus();
      await userEvent.keyboard("{PageDown}");
      await vi.waitFor(() => expect(rowOfFocus()).toBeGreaterThan(before));
      steps.push(rowOfFocus() - before);
    }
    expect(new Set(steps).size).toBe(1);
    expect(steps[0]).toBeGreaterThan(4);
    expect(blankCount(5)).toBeGreaterThan(50);
  });

  it("shows row numbers in the marker column", async () => {
    await mount(2, { rowMarkers: "number" });
    const numbers = Array.from(document.querySelectorAll("[data-grid-blank-marker] > div"), (line) => line.textContent);
    expect(numbers.slice(0, 3)).toEqual(["3", "4", "5"]);
  });

  it("sits below rows of different heights, and a click lands on the row under the pointer", async () => {
    await mount(3, { getRowHeight: (_row, index) => 40 + index * 20 });
    const last = cellOf(2, 0)!.getBoundingClientRect();
    expect(Math.abs(layer().getBoundingClientRect().top - last.bottom)).toBeLessThan(1);
    const box = layer().getBoundingClientRect();
    await userEvent.click(layer(), { position: { x: 80, y: Math.round((box.height / 50) * 1.5) } });
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(4, 0)));
  });

  it("mounts no cell for a blank row but the active one", async () => {
    await mount(2);
    await clickBlank(3, 0);
    await vi.waitFor(() => expect(layer().querySelectorAll('[role="gridcell"]')).toHaveLength(1));
  });
});

describe("an open editor in a blank cell", () => {
  async function typeInBlank(offset: number, text: string) {
    await clickBlank(offset, 0);
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(2 + offset, 0)));
    await userEvent.keyboard(text);
    await vi.waitFor(() => expect(cellOf(2 + offset, 0)?.querySelector("input")?.value).toBe(text));
  }

  it("commits when the user clicks a data cell", async () => {
    const changes = await mount(2);
    await typeInBlank(2, "hello");
    await userEvent.click(cellOf(0, 1)!);
    await vi.waitFor(() => expect(cellOf(4, 0)?.textContent).toBe("hello"));
    expect(changes).toHaveLength(1);
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(1, 1)));
  });

  it("commits when the user clicks a blank cell above it, and the cursor goes there", async () => {
    await mount(2);
    await typeInBlank(4, "hello");
    await clickBlank(1, 1);
    await vi.waitFor(() => expect(cellOf(6, 0)?.textContent).toBe("hello"));
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(3, 1)));
  });

  it("keeps the typed text when a row arrives", async () => {
    await mount(2);
    await typeInBlank(1, "hello");
    pushRow({ id: "late", name: "late", city: "" });
    await vi.waitFor(() => expect(cellOf(4, 0)?.querySelector("input")?.value).toBe("hello"));
  });
});

it("a click on a blank row number selects no cell", async () => {
  await mount(2, { rowMarkers: "number" });
  const marker = document.querySelector<HTMLElement>("[data-grid-blank-marker]")!;
  await userEvent.click(marker, { position: { x: 5, y: 50 } });
  await rest();
  expect(document.querySelector("[data-grid-blank-rows] [role='gridcell']")).toBeNull();
});

it("a grid without a bounded height does not grow by itself", async () => {
  const counts = new Set<number>();
  const observer = new MutationObserver(() => grid() && counts.add(blankCount(2)));
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ["aria-rowcount"] });
  await mount(2, {}, "");
  await rest();
  observer.disconnect();
  expect([...counts]).toEqual([50]);
});

it("a range drag at the bottom edge stops at the last data row", async () => {
  await mount(30);
  const cell = cellOf(0, 0)!;
  const box = grid().getBoundingClientRect();
  const from = cell.getBoundingClientRect();
  cell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: from.left + 5, clientY: from.top + 5 }));
  document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: from.left + 5, clientY: box.bottom - 2 }));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, clientX: from.left + 5, clientY: box.bottom - 2 }));
  const last = cellOf(29, 0)!.getBoundingClientRect();
  expect(last.bottom).toBeGreaterThan(box.bottom - 2 * last.height);
  expect(blankCount(30)).toBe(50);
});

it("reports the last data row as rendered while only blank rows are in view, so a server source keeps it", async () => {
  const onRenderedRowsChange = vi.fn();
  await mount(5, { onRenderedRowsChange });
  grid().scrollTop = 30 * rowHeight();
  await vi.waitFor(() => expect(onRenderedRowsChange).toHaveBeenLastCalledWith({ start: 4, end: 5 }));
});

describe("the focus around the blank rows", () => {
  const outside = () => document.querySelector<HTMLInputElement>('input[aria-label="Outside"]')!;
  const after = () => document.querySelector<HTMLElement>("[data-after-grid]")!;

  it("a click on a blank cell takes the focus from a text field outside the grid", async () => {
    await mount(2);
    await userEvent.click(outside());
    await clickBlank(1, 0);
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(3, 0)));
  });

  it("a click on the blank cell that is already active takes the focus back", async () => {
    await mount(2);
    await clickBlank(1, 0);
    await userEvent.click(outside());
    await clickBlank(1, 0);
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(3, 0)));
  });

  it("Tab out of a blank editor leaves the grid, with and without a typed value", async () => {
    const changes = await mount(2);
    for (const keys of ["{F2}{Tab}", "x{Tab}"]) {
      await clickBlank(1, 0);
      await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(3, 0)));
      await userEvent.keyboard(keys);
      await rest();
      expect(document.activeElement).toBe(after());
    }
    expect(changes).toHaveLength(1);
  });

  it("a press on a blank row number commits the open editor of a data cell", async () => {
    await mount(2, { rowMarkers: "number" });
    await userEvent.dblClick(cellOf(0, 0)!);
    await vi.waitFor(() => expect(cellOf(0, 0)?.querySelector("input")).toBeTruthy());
    await userEvent.keyboard("!");
    await userEvent.click(document.querySelector<HTMLElement>("[data-grid-blank-marker]")!, { position: { x: 5, y: 50 } });
    await vi.waitFor(() => expect(cellOf(0, 0)?.querySelector("input")).toBeNull());
    expect(cellOf(0, 0)?.textContent).toBe("Name 0!");
  });
});

it.each([
  ["an empty grid", 0, "h-75"],
  ["a grid taller than the window", 5, "h-[1200px]"],
])("%s gives the blank rows back after a scroll to the top", async (_name, rows, className) => {
  await mount(rows, {}, className);
  grid().scrollTop = grid().scrollHeight;
  await vi.waitFor(() => expect(blankCount(rows)).toBeGreaterThan(50));
  await rest();
  grid().scrollTop = 0;
  await vi.waitFor(() => expect(blankCount(rows)).toBe(50));
});

it("keeps its rows and its scroll position while it is hidden", async () => {
  await mount(5);
  await vi.waitFor(() => {
    grid().scrollTop = grid().scrollHeight;
    expect(blankCount(5)).toBeGreaterThanOrEqual(200);
  }, { timeout: 5000, interval: 100 });
  await rest();
  const before = [blankCount(5), grid().scrollTop];
  const host = grid().parentElement!;
  host.style.display = "none";
  await rest();
  host.style.display = "";
  await rest();
  expect([blankCount(5), before[1]! > 0]).toEqual([before[0], true]);
});

it("a row drag at the bottom edge stops at the last data row", async () => {
  await mount(30, { rowMarkers: "reorder-number" });
  const marker = document.querySelector<HTMLElement>('[role="row"][aria-rowindex="2"] [data-grid-reorder-handle]')!;
  const from = marker.getBoundingClientRect();
  const box = grid().getBoundingClientRect();
  const at = { bubbles: true, button: 0, pointerId: 1, clientX: from.left + 5 };
  marker.dispatchEvent(new PointerEvent("pointerdown", { ...at, clientY: from.top + 5 }));
  document.dispatchEvent(new PointerEvent("pointermove", { ...at, clientY: from.top + 40 }));
  document.dispatchEvent(new PointerEvent("pointermove", { ...at, clientY: box.bottom - 2 }));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const scrolled = grid().scrollTop;
  document.dispatchEvent(new PointerEvent("pointerup", { ...at, clientY: box.bottom - 2 }));
  expect([scrolled > 0, blankCount(30)]).toEqual([true, 50]);
  expect(cellOf(29, 0)).toBeTruthy();
});
