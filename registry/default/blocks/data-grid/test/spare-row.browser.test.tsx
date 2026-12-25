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
    expect(row.textContent).toContain("Add row");
    const last = cellOf(2, 0)!.getBoundingClientRect();
    expect(Math.abs(row.getBoundingClientRect().top - last.bottom)).toBeLessThan(1.5);
  });

  it("five clicks on its + add five empty rows, and the cursor waits in the first editable cell of the last one", async () => {
    const changes = await mount(3, true, true);
    const plus = () => spare()!.querySelector<HTMLElement>('[data-grid-marker-cell] button[aria-label="Add row"]')!;
    for (let i = 1; i <= 5; i++) {
      await userEvent.click(plus());
      await vi.waitFor(() => expect(changes).toHaveLength(i));
    }
    expect(changes.map((change) => change.ops)).toMatchObject(Array.from({ length: 5 }, (_, i) => [{ type: "insert", index: 3 + i, row: { name: "", city: "" } }]));
    await vi.waitFor(() => expect(document.activeElement).toBe(cellOf(7, 1)));

    await userEvent.keyboard("Rome{Enter}");

    await vi.waitFor(() => expect(cellOf(7, 1)!.textContent).toBe("Rome"));
    expect(dataRows()).toHaveLength(8);
  });

  it("Enter on its focused + adds a row", async () => {
    const changes = await mount(3, true, true);
    spare()!.querySelector<HTMLElement>("[data-grid-marker-cell] button")!.focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 3 }]);
    expect(document.querySelector("[data-editing]")).toBeNull();
  });

  it("a click on a cell without markers adds a row, and no spare cell takes the cursor or a ring", async () => {
    const changes = await mount(3);
    await userEvent.click(spareCell(1)!);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await vi.waitFor(() => expect(cellOf(3, 0)?.hasAttribute("data-active")).toBe(true));
    for (const cell of spare()!.querySelectorAll<HTMLElement>('[role="gridcell"]')) {
      expect(cell.hasAttribute("data-active")).toBe(false);
      expect(getComputedStyle(cell, "::after").boxShadow).toBe("none");
    }
    expect(spare()!.querySelector("[data-grid-spare-ring]")).toBeNull();
  });

  it("paints one ring around the whole active row, and none on its cell", async () => {
    await mount(3);
    await userEvent.click(cellOf(2, 0)!);
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(spareCell(0)?.hasAttribute("data-active")).toBe(true));
    const rings = spare()!.querySelectorAll<HTMLElement>("[data-grid-spare-ring]");
    expect(rings).toHaveLength(1);
    const ring = rings[0]!.getBoundingClientRect();
    const row = spare()!.getBoundingClientRect();
    expect([Math.round(ring.left - row.left), Math.round(ring.width - row.width), Math.round(ring.height - row.height)]).toEqual([0, 0, 0]);
    expect(getComputedStyle(spareCell(0)!, "::after").boxShadow).toBe("none");
  });

  it.each([
    ["at the bottom of a long grid", 1000, 2, false],
    ["after the last row of a short grid", 3, 1, true],
  ])("a double click %s adds one row per click that hits it, and the dblclick edits only a row it lands on", async (_name, rows, added, edits) => {
    const changes = await mount(rows);
    await userEvent.dblClick(spareCell(1)!);
    await vi.waitFor(() => expect(changes).toHaveLength(added));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(changes).toHaveLength(added);
    expect(document.querySelector("[data-editing]") !== null).toBe(edits);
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

  it("a click on it during a spare edit commits the typed row", async () => {
    const changes = await mount(3);
    await userEvent.click(cellOf(2, 0)!);
    await userEvent.keyboard("{ArrowDown}Ada");
    await vi.waitFor(() => expect(spare()!.querySelector("[data-editing]")).toBeTruthy());
    await userEvent.click(spareCell(1)!);
    await vi.waitFor(() => expect(cellOf(3, 0)?.textContent).toBe("Ada"));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 3, row: { name: "Ada" } }]);
    expect(document.querySelector("[data-editing]")).toBeNull();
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

  it("stays at the bottom of a long grid, and a click there appends a row at the end and scrolls to it", async () => {
    const changes = await mount(1000);
    const scroller = document.querySelector<HTMLElement>('[role="grid"]')!;
    const row = spare()!;
    const box = row.getBoundingClientRect();
    const root = scroller.getBoundingClientRect();
    expect(box.bottom).toBeLessThanOrEqual(root.bottom + 1);
    expect(box.top).toBeGreaterThan(root.top);
    await userEvent.click(spareCell(1)!);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 1000, row: { name: "", city: "" } }]);
    await vi.waitFor(() => expect(cellOf(1000, 0)?.hasAttribute("data-active")).toBe(true));
    await userEvent.keyboard("Rome{Enter}");
    await vi.waitFor(() => expect(cellOf(1000, 0)!.textContent).toBe("Rome"));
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

  it.each([["Space", " "], ["Enter", "{Enter}"]])("%s on the active spare row adds one empty row", async (_name, key) => {
    const changes = await mountTasks();
    await userEvent.click(cellOf(0, 0)!);
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(spareCell(0)?.hasAttribute("data-active")).toBe(true));
    await userEvent.keyboard(key);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]!.ops).toMatchObject([{ type: "insert", index: 1, row: { id: "t1", done: false } }]);
    expect(document.querySelector("[data-editing]")).toBeNull();
  });

  it("a double tap that the browser ends with a dblclick adds one row per tap and checks no box", async () => {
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
    await vi.waitFor(() => expect(changes).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(changes.map((change) => change.ops)).toMatchObject([[{ type: "insert", row: { done: false } }], [{ type: "insert", row: { done: false } }]]);
    expect(document.querySelector("[data-editing]")).toBeNull();
  });
});

describe("touch on the spare row", () => {
  const touch = (target: Element | Document, type: string, y = 0) => {
    const box = spareCell(0)!.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: box.left + 8, clientY: box.top + 8 + y }));
  };
  const tap = () => {
    const cell = spareCell(0)!;
    const box = cell.getBoundingClientRect();
    touch(cell, "pointerdown");
    touch(document, "pointerup");
    cell.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: box.left + 8, clientY: box.top + 8 }));
  };
  const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  it("a pan that starts on it keeps the cursor where it was and adds no row", async () => {
    const changes = await mount(1000);
    touch(spareCell(0)!, "pointerdown");
    await frames();
    expect(spareCell(0)!.hasAttribute("data-active")).toBe(false);
    touch(document, "pointermove", -60);
    touch(document, "pointercancel", -60);
    await frames();
    expect(spareCell(0)!.hasAttribute("data-active")).toBe(false);
    expect(changes).toHaveLength(0);
  });

  it("a tap adds a row without selection handles, and starts no edit", async () => {
    const changes = await mount(3);
    tap();
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await vi.waitFor(() => expect(cellOf(3, 0)!.hasAttribute("data-active")).toBe(true));
    await frames();
    expect(document.querySelectorAll("[data-grid-selection-handle]")).toHaveLength(0);
    expect(document.querySelector("[data-editing]")).toBeNull();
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

it("Tab after typing into the spare row leaves the grid", async () => {
  const changes: DataChange<Row>[] = [];
  await render(
    <>
      <Host start={makeRows(1)} changes={changes} />
      <button type="button" data-after-grid="">
        After
      </button>
    </>,
  );
  await vi.waitFor(() => expect(cellOf(0, 0)).toBeTruthy());
  await userEvent.click(cellOf(0, 0)!);
  await userEvent.keyboard("{ArrowDown}x{Tab}");
  await vi.waitFor(() => expect(changes).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(document.activeElement).toBe(document.querySelector("[data-after-grid]"));
});
