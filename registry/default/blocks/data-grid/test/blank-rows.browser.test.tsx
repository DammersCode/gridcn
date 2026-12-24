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

type Extra = Partial<Pick<DataGridProviderProps<Row>, "spareRow" | "rowMarkers" | "getRowHeight">>;

function Host({ start, changes, extra }: { start: Row[]; changes: DataChange<Row>[]; extra: Extra }) {
  const [data, setData] = useState<readonly Row[]>(start);
  return (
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
      <DataGridRoot className="h-75" aria-label="Sheet">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

async function mount(rows: number, extra: Extra = {}) {
  const changes: DataChange<Row>[] = [];
  await render(
    <StrictMode>
      <Host start={makeRows(rows)} changes={changes} extra={extra} />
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
    expect(blankCount(5)).toBe(50);
    grid().scrollTop = grid().scrollHeight;
    await vi.waitFor(() => expect(blankCount(5)).toBe(100));
    await rest();
    expect(blankCount(5)).toBe(100);
    grid().scrollTop = grid().scrollHeight;
    await vi.waitFor(() => expect(blankCount(5)).toBe(150));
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
