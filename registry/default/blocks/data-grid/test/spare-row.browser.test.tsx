import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode, useState } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; name: string; city: string };

const columns = [
  { id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 160 },
  { id: "city", header: "City", accessorKey: "city" as const, type: "text" as const, width: 160 },
];

const makeRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, city: "Oslo" }));

function Host({ start, spareRow = true, changes, markers = false }: { start: Row[]; spareRow?: boolean; changes: DataChange<Row>[]; markers?: boolean }) {
  const [data, setData] = useState<readonly Row[]>(start);
  let next = 0;
  return (
    <DataGridProvider
      data={data}
      columns={markers ? [{ ...columns[0]!, readOnly: true }, columns[1]!] : columns}
      rowMarkers={markers ? "both" : "none"}
      getRowId={(r) => r.id}
      spareRow={spareRow}
      createRow={() => ({ id: `new${data.length}-${next++}`, name: "", city: "" })}
      onDataChange={(rows, change) => {
        changes.push(change);
        setData(rows);
      }}
    >
      <DataGridRoot className="h-75" aria-label="Spare row">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

const spare = () => document.querySelector<HTMLElement>("[data-spare-row]");
const spareCell = (col: number) => spare()?.querySelectorAll<HTMLElement>('[role="gridcell"][aria-colindex]')[col] ?? null;
const dataRows = () => document.querySelectorAll('[data-grid-rows-canvas] [role="row"]:not([data-spare-row])');
const cellOf = (row: number, col: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][aria-colindex="${col + 1}"]`);

async function mount(rows: number, spareRow = true, markers = false) {
  const changes: DataChange<Row>[] = [];
  await render(
    <StrictMode>
      <Host start={makeRows(rows)} spareRow={spareRow} changes={changes} markers={markers} />
    </StrictMode>,
  );
  await vi.waitFor(() => expect(cellOf(0, 0)).toBeTruthy());
  return changes;
}

describe("the spare row", () => {
  it("renders right after the last row of a short grid, with a name and a placeholder", async () => {
    await mount(3);
    const row = spare()!;
    expect(row.getAttribute("aria-label")).toBe("New row");
    expect(row.textContent).toContain("New row: type or paste");
    const last = cellOf(2, 0)!.getBoundingClientRect();
    expect(Math.abs(row.getBoundingClientRect().top - last.bottom)).toBeLessThan(1.5);
  });

  it("a click or tap on its + puts the cursor on the first editable cell, ready to type", async () => {
    const changes = await mount(3, true, true);
    const marker = spare()!.querySelector<HTMLElement>("[data-grid-marker-cell]")!;
    await userEvent.click(marker);
    await vi.waitFor(() => expect(document.activeElement).toBe(spareCell(1)));
    expect(changes).toHaveLength(0);

    await userEvent.keyboard("Rome{Enter}");

    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", row: { city: "Rome" } }]);
  });

  it("renders nothing without spareRow", async () => {
    await mount(3, false);
    expect(spare()).toBeNull();
  });

  it("ArrowDown from the last row lands on it, typing creates one row, and a new spare row follows", async () => {
    const changes = await mount(3);
    await userEvent.click(cellOf(2, 0)!);
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(spareCell(0)?.hasAttribute("data-active")).toBe(true));
    expect(spare()!.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("Dee");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(dataRows()).toHaveLength(4));
    expect(changes).toHaveLength(1);
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 3, row: { name: "Dee" } }]);
    expect(cellOf(3, 0)!.textContent).toBe("Dee");
    await vi.waitFor(() => expect(spareCell(0)?.hasAttribute("data-active")).toBe(true));
  });

  it("goes on in the cell a click chose, so the next typing fills the same new row", async () => {
    const changes = await mount(3);
    await userEvent.click(spareCell(0)!);
    await userEvent.keyboard("Ada");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
    await userEvent.click(spareCell(1)!);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await vi.waitFor(() => expect(cellOf(3, 1)?.hasAttribute("data-active")).toBe(true));
    await userEvent.keyboard("Rome{Enter}");
    await vi.waitFor(() => expect(cellOf(3, 1)!.textContent).toBe("Rome"));
    expect(cellOf(3, 0)!.textContent).toBe("Ada");
    expect(dataRows()).toHaveLength(4);
  });

  it("Escape leaves no row", async () => {
    const changes = await mount(3);
    await userEvent.click(cellOf(2, 0)!);
    await userEvent.keyboard("{ArrowDown}x");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeNull());
    expect(changes).toHaveLength(0);
    expect(dataRows()).toHaveLength(3);
  });

  it("stays at the bottom of a long grid, and a click and typing there append at the end", async () => {
    const changes = await mount(1000);
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    const row = spare()!;
    const box = row.getBoundingClientRect();
    const root = scroller.getBoundingClientRect();
    expect(box.bottom).toBeLessThanOrEqual(root.bottom + 1);
    expect(box.top).toBeGreaterThan(root.top);
    await userEvent.click(spareCell(1)!);
    await vi.waitFor(() => expect(spareCell(1)?.hasAttribute("data-active")).toBe(true));
    await userEvent.keyboard("Rome{Enter}");
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 1000, row: { city: "Rome" } }]);
  });
});

describe("a checkbox on the spare row", () => {
  type Task = { id: string; title: string; done: boolean };
  const taskColumns = [
    { id: "title", header: "Title", accessorKey: "title" as const, type: "text" as const, width: 160 },
    { id: "done", header: "Done", accessorKey: "done" as const, type: "checkbox" as const, width: 90 },
  ];
  function Tasks({ changes }: { changes: DataChange<Task>[] }) {
    const [data, setData] = useState<readonly Task[]>([{ id: "t0", title: "a", done: false }]);
    return (
      <DataGridProvider data={data} columns={taskColumns} getRowId={(r) => r.id} spareRow createRow={() => ({ id: `t${data.length}`, title: "", done: false })} onDataChange={(rows, change) => {
        changes.push(change);
        setData(rows);
      }}>
        <DataGridRoot className="h-75" aria-label="Tasks">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  async function mountTasks() {
    const changes: DataChange<Task>[] = [];
    await render(<StrictMode><Tasks changes={changes} /></StrictMode>);
    await vi.waitFor(() => expect(spareCell(1)).toBeTruthy());
    return changes;
  }

  it("Space checks the box of a new row", async () => {
    const changes = await mountTasks();
    await userEvent.click(spareCell(1)!);
    await userEvent.keyboard(" ");
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 1, row: { id: "t1", done: true } }]);
    expect(dataRows()).toHaveLength(2);
  });

  it("a double tap checks the box of one new row, also when the browser sends a dblclick after it", async () => {
    const changes = await mountTasks();
    const cell = spareCell(1)!;
    const box = cell.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: box.right - 4, clientY: box.top + 4 };
    const touch = (target: Element | Document, type: string) => target.dispatchEvent(new PointerEvent(type, { ...at, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0 }));
    for (const detail of [1, 2]) {
      touch(cell, "pointerdown");
      touch(document, "pointerup");
      cell.dispatchEvent(new MouseEvent("click", { ...at, detail }));
    }
    cell.dispatchEvent(new MouseEvent("dblclick", { ...at, detail: 2 }));
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(changes).toHaveLength(1);
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", row: { id: "t1", done: true } }]);
  });

  it("a double click checks the box of a new row", async () => {
    const changes = await mountTasks();
    await userEvent.dblClick(spareCell(1)!);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 1, row: { done: true } }]);
  });
});

describe("touch on the spare row", () => {
  const touch = (target: Element | Document, type: string, y = 0) => {
    const box = spareCell(0)!.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: box.left + 8, clientY: box.top + 8 + y }));
  };
  const tap = () => {
    touch(spareCell(0)!, "pointerdown");
    touch(document, "pointerup");
  };
  const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  it("a pan that starts on it keeps the cursor where it was", async () => {
    await mount(1000);
    touch(spareCell(0)!, "pointerdown");
    await frames();
    expect(spareCell(0)!.hasAttribute("data-active")).toBe(false);
    touch(document, "pointermove", -60);
    touch(document, "pointercancel", -60);
    await frames();
    expect(spareCell(0)!.hasAttribute("data-active")).toBe(false);
  });

  it("a tap selects it without selection handles, and a double tap edits it", async () => {
    await mount(3);
    tap();
    await vi.waitFor(() => expect(spareCell(0)!.hasAttribute("data-active")).toBe(true));
    await frames();
    expect(document.querySelectorAll("[data-grid-selection-handle]")).toHaveLength(0);
    tap();
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
  });
});

describe("the spare row in RTL", () => {
  it("keeps its cells under their columns after a sideways scroll", async () => {
    const wide = columns.map((column) => ({ ...column, width: 400 }));
    await render(
      <DataGridProvider data={makeRows(1000)} columns={wide} getRowId={(r) => r.id} spareRow createRow={() => ({ id: "n", name: "", city: "" })}>
        <DataGridRoot direction="rtl" className="h-75 w-100" aria-label="Right to left">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await vi.waitFor(() => expect(spareCell(0)).toBeTruthy());
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    scroller.scrollLeft = -300;
    await vi.waitFor(() => expect(scroller.scrollLeft).toBe(-300));
    await vi.waitFor(() => {
      const header = document.querySelector('[role="columnheader"][data-column-id="city"]')!.getBoundingClientRect();
      const cell = spare()!.querySelector('[data-column-id="city"]')!.getBoundingClientRect();
      expect(header.left).toBeLessThan(scroller.getBoundingClientRect().right);
      expect(Math.abs(cell.left - header.left)).toBeLessThan(1.5);
    });
  });
});

describe("the spare row placeholder", () => {
  it("covers its row from the top down to the row line, and the row draws no column lines", async () => {
    await render(
      <StrictMode>
        <DataGridProvider data={makeRows(3)} columns={[{ ...columns[0]!, width: 60 }, ...columns.slice(1)]} getRowId={(r) => r.id} spareRow createRow={() => ({ id: "n", name: "", city: "" })}>
          <DataGridRoot className="h-75" aria-label="Narrow first">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </StrictMode>,
    );
    await vi.waitFor(() => expect(spare()?.querySelector("span")).toBeTruthy());
    const cell = spareCell(0)!.getBoundingClientRect();
    const text = spare()!.querySelector("span")!.getBoundingClientRect();
    expect(text.right).toBeGreaterThan(cell.right);
    expect(Math.abs(text.top - cell.top)).toBeLessThan(0.5);
    expect(Math.abs(text.bottom - (cell.bottom - 1))).toBeLessThan(0.5);
    for (const each of spare()!.querySelectorAll<HTMLElement>('[role="gridcell"][aria-colindex]')) expect(getComputedStyle(each).borderInlineEndWidth).toBe("0px");
  });

  it.each([
    ["one narrow column", [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 60 }]],
    ["a pinned first column", [{ ...columns[0]!, width: 60, pin: "start" as const }, ...columns.slice(1)]],
  ])("does not widen the scroll area with %s", async (_, cols) => {
    await render(
      <StrictMode>
        <DataGridProvider data={makeRows(3)} columns={cols} getRowId={(r) => r.id} spareRow createRow={() => ({ id: "n", name: "", city: "" })}>
          <DataGridRoot className="h-75 w-40" aria-label="Narrow">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </StrictMode>,
    );
    await vi.waitFor(() => expect(spare()).toBeTruthy());
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    const scrollers = [scroller, ...scroller.querySelectorAll<HTMLElement>("*")].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX));
    expect(scrollers.length).toBeGreaterThan(0);
    const grid = cols.reduce((sum, c) => sum + c.width, 0);
    for (const el of scrollers) expect(el.scrollWidth).toBeLessThanOrEqual(Math.max(el.clientWidth, grid + 1));
  });
});
