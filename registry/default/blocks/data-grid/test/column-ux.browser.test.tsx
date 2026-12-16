import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { defineColumns, DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot } from "../data-grid";
import { GRID_ATTR, gridAttrSelector } from "../data-grid-sdk";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply — without it the layout bug can't reproduce
import "@/app/global.css";
import { clipboardEvent } from "./engine.test-helper";

type Row = { id: string; name: string; email: string; age: number };

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `row-${i}`,
    name: `Person ${i}`,
    email: `person${i}@example.com`,
    age: 18 + (i % 60),
  }));
}

const columns = defineColumns<Row>()([
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 80 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 100 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 120 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
] as const);

function headerCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')];
}

function gridCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[role="gridcell"]:not(${gridAttrSelector("markerCell")})`)];
}

async function pointerDrag(from: HTMLElement, toX: number, toY: number, opts?: { steps?: number }) {
  const rect = from.getBoundingClientRect();
  await from.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }),
  );
  const steps = opts?.steps ?? 1;
  for (let i = 1; i <= steps; i++) {
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: toX, clientY: toY }),
    );
    await new Promise((r) => requestAnimationFrame(r));
  }
  document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
  await new Promise((r) => requestAnimationFrame(r));
}

/** Dispatches a native `copy` on the grid root and returns the TSV text — used to observe the
 * column-selection channel, which (like row selection) has no dedicated overlay of its own; it
 * only shows up through the clipboard scope (see clipboard/copy-scope.ts's resolveCopyScope). */
async function copyText(): Promise<string> {
  const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
  const dataTransfer = new DataTransfer();
  const event = clipboardEvent("copy", dataTransfer);
  grid.dispatchEvent(event);
  await new Promise((r) => setTimeout(r, 0));
  return dataTransfer.getData("text/plain");
}

describe("column resize", () => {
  it("dragging the resize handle changes the column's width", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!; // "id" column, width 80
    const before = header.getBoundingClientRect().width;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const handleRect = handle.getBoundingClientRect();

    await handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: handleRect.left, clientY: handleRect.top }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: handleRect.left + 60, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    const after = headerCells()[0]!.getBoundingClientRect().width;
    expect(after).toBeGreaterThan(before + 40);
  });

  it("a cancelled pointer (pointercancel) ends the resize without committing the layout", async () => {
    const onColumnLayoutChange = vi.fn();
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" onColumnLayoutChange={onColumnLayoutChange} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const handle = headerCells()[0]!.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const handleRect = handle.getBoundingClientRect();

    await handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: handleRect.left, clientY: handleRect.top }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: handleRect.left + 60, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(onColumnLayoutChange).not.toHaveBeenCalled();
  });

  it("Escape ends the resize without committing the layout and restores the width", async () => {
    const onColumnLayoutChange = vi.fn();
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" onColumnLayoutChange={onColumnLayoutChange} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!;
    const widthBefore = header.getBoundingClientRect().width;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const handleRect = handle.getBoundingClientRect();

    handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: handleRect.left, clientY: handleRect.top }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: handleRect.left + 60, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(onColumnLayoutChange).not.toHaveBeenCalled();
    expect(header.getBoundingClientRect().width).toBe(widthBefore);
  });

  it("a resize drag with a synthetic pointer id (capture refused) still changes the width", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!;
    const before = header.getBoundingClientRect().width;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const handleRect = handle.getBoundingClientRect();

    await handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 4242, clientX: handleRect.left, clientY: handleRect.top }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 4242, clientX: handleRect.left + 60, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 4242 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(headerCells()[0]!.getBoundingClientRect().width).toBeGreaterThan(before + 40);
  });

  it("double-clicking the resize handle autosizes the column to fit its widest view content", async () => {
    const wideRows = makeRows(5);
    wideRows[0]!.name = "A Very Very Long Name That Needs Room";
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={wideRows} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[1]!; // "name" column, width 100
    const before = header.getBoundingClientRect().width;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;

    await userEvent.dblClick(handle);

    const after = headerCells()[1]!.getBoundingClientRect().width;
    expect(after).toBeGreaterThan(before);
  });

  it("autosize follows the cell padding of the active spacing scale", async () => {
    const rows = makeRows(3);
    rows[0]!.name = "A Very Very Long Name That Needs Room";
    async function autosizedNameWidth(spacing: string) {
      const view = await render(
        <div style={{ height: 200, ["--spacing" as string]: spacing }}>
          <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[200px]" />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      const handle = headerCells()[1]!.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
      await userEvent.dblClick(handle);
      const width = headerCells()[1]!.getBoundingClientRect().width;
      await view.unmount();
      return width;
    }
    const base = await autosizedNameWidth("0.25rem");
    const roomy = await autosizedNameWidth("0.375rem");
    expect(roomy - base).toBeGreaterThanOrEqual(7);
    expect(roomy - base).toBeLessThanOrEqual(9);
  });

  it("autosize keeps the cell padding when row markers are on", async () => {
    const rows = makeRows(3);
    rows[0]!.name = "A Very Very Long Name That Needs Room";
    await render(
      <div style={{ height: 200 }}>
        <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[200px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells().find((h) => h.dataset["columnId"] === "name")!;
    await userEvent.dblClick(header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!);
    const nameCell = gridCells().find((c) => c.textContent === rows[0]!.name)!;
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(nameCell).font}`;
    probe.textContent = rows[0]!.name;
    document.body.append(probe);
    const textWidth = probe.getBoundingClientRect().width;
    probe.remove();
    const after = headerCells().find((h) => h.dataset["columnId"] === "name")!.getBoundingClientRect().width;
    expect(after).toBeGreaterThanOrEqual(textWidth + 16);
  });

  it("double-clicking the handle sizes the column to a long value that sits outside the mounted window", async () => {
    const rows = makeRows(60);
    rows[59]!.name = "A Very Very Long Name That Sits Far Below The Fold And Needs Room";
    await render(
      <div style={{ height: 160 }}>
        <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[160px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    // row 59 is not mounted: the on-screen name values are all short ("Person i")
    const header = headerCells()[1]!; // "name" column, width 100
    const before = header.getBoundingClientRect().width;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;

    await userEvent.dblClick(handle);

    // the off-window 58-char value must drive the width far past the 100px def
    expect(headerCells()[1]!.getBoundingClientRect().width).toBeGreaterThan(before + 150);
  });

  it("resizable: false on a column omits its resize handle", async () => {
    const noResizeColumns = columns.map((c) => (c.id === "id" ? { ...c, resizable: false } : c));
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={noResizeColumns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!;
    expect(header.querySelector(gridAttrSelector("resizeHandle"))).toBeNull();
  });
});

describe("column reorder", () => {
  it("dragging a header horizontally past another header reorders the columns", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const idHeader = headerCells()[0]!; // aria-colindex=1
    const emailHeader = headerCells()[2]!; // aria-colindex=3
    const emailRect = emailHeader.getBoundingClientRect();

    await pointerDrag(idHeader, emailRect.left + emailRect.width - 5, emailRect.top + emailRect.height / 2, { steps: 3 });

    const newOrder = headerCells().map((h) => h.getAttribute("data-column-id"));
    expect(newOrder.indexOf("id")).toBeGreaterThan(newOrder.indexOf("name"));
  });

  it("real mouse input dragging a header onto another reorders with default column selection", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await userEvent.dragAndDrop(headerCells()[0]!, headerCells()[2]!);

    const newOrder = headerCells().map((h) => h.getAttribute("data-column-id"));
    expect(newOrder.indexOf("id")).toBeGreaterThan(newOrder.indexOf("name"));
  });

  it("a cancelled pointer (pointercancel) ends the header drag without reordering", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const before = headerCells().map((h) => h.getAttribute("data-column-id"));
    const emailRect = headerCells()[2]!.getBoundingClientRect();
    const idRect = headerCells()[0]!.getBoundingClientRect();

    await headerCells()[0]!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: idRect.left + 2, clientY: idRect.top + idRect.height / 2 }),
    );
    for (let i = 0; i < 3; i++) {
      document.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: emailRect.right - 5, clientY: emailRect.top + emailRect.height / 2 }),
      );
      await new Promise((r) => requestAnimationFrame(r));
    }
    document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    expect(headerCells().map((h) => h.getAttribute("data-column-id"))).toEqual(before);
  });

  it("Escape during a header drag hides the drop line and the release reorders nothing", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const before = headerCells().map((h) => h.getAttribute("data-column-id"));
    const emailRect = headerCells()[2]!.getBoundingClientRect();
    const idRect = headerCells()[0]!.getBoundingClientRect();
    const at = { clientX: emailRect.right - 5, clientY: emailRect.top + emailRect.height / 2 };

    await headerCells()[0]!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: idRect.left + 2, clientY: idRect.top + idRect.height / 2 }),
    );
    for (let i = 0; i < 3; i++) {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, ...at }));
      await new Promise((r) => requestAnimationFrame(r));
    }
    await expect.poll(() => document.querySelectorAll("[data-grid-drop-indicator]").length).toBeGreaterThan(0);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => document.querySelectorAll("[data-grid-drop-indicator]").length).toBe(0);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, ...at }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    expect(headerCells().map((h) => h.getAttribute("data-column-id"))).toEqual(before);
  });

  it("a plain click on a header still selects the column (no drag = no reorder)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder headerClickBehavior="select" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameHeader = headerCells()[1]!;
    await userEvent.click(nameHeader);

    // column-select gesture applied: the whole "name" column is the clipboard copy scope
    // (selection.columns has no overlay of its own — see clipboard/copy-scope.ts's resolveCopyScope).
    const text = await copyText();
    expect(text.split("\n")[0]).toBe("Person 0");
    expect(text.split("\n")).toHaveLength(20);
    // and no reorder happened — order unchanged.
    const order = headerCells().map((h) => h.getAttribute("data-column-id"));
    expect(order).toEqual(["id", "name", "email", "age"]);
  });

  it("shift+drag across headers always extends the selection range, never reorders", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder headerClickBehavior="select" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameHeader = headerCells()[1]!;
    const ageHeader = headerCells()[3]!;
    const ageRect = ageHeader.getBoundingClientRect();

    const rect = nameHeader.getBoundingClientRect();
    await nameHeader.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, shiftKey: true, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, shiftKey: true, clientX: ageRect.left + 5, clientY: ageRect.top + rect.height / 2 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, shiftKey: true }));
    await new Promise((r) => requestAnimationFrame(r));

    // order must be unchanged — shift+drag never reorders regardless of movement.
    const order = headerCells().map((h) => h.getAttribute("data-column-id"));
    expect(order).toEqual(["id", "name", "email", "age"]);
    // shift+drag extended the column-select range to "name".."age" — 3 columns wide per row.
    const text = await copyText();
    expect(text.split("\n")[0]!.split("\t")).toHaveLength(3);
  });

  it("enableColumnReorder=false disables the reorder gesture", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder={false} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const idHeader = headerCells()[0]!;
    const emailHeader = headerCells()[2]!;
    const emailRect = emailHeader.getBoundingClientRect();

    await pointerDrag(idHeader, emailRect.left + emailRect.width - 5, emailRect.top + emailRect.height / 2, { steps: 3 });

    const order = headerCells().map((h) => h.getAttribute("data-column-id"));
    expect(order).toEqual(["id", "name", "email", "age"]);
  });
});

describe("sort mode (headerClickBehavior)", () => {
  it("by default cycles asc -> desc -> none on repeated plain clicks and renders an indicator + aria-sort", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameHeader = headerCells()[1]!;

    await userEvent.click(nameHeader);
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(nameHeader.querySelector(gridAttrSelector("sortIndicator"))).not.toBeNull();

    await userEvent.click(nameHeader);
    expect(nameHeader).toHaveAttribute("aria-sort", "descending");

    await userEvent.click(nameHeader);
    expect(nameHeader).toHaveAttribute("aria-sort", "none");
    expect(nameHeader.querySelector(gridAttrSelector("sortIndicator"))).toBeNull();
  });

  it("a custom (ReactNode) header draws the built-in sort arrow, and sortIndicator: false opts out", async () => {
    const customColumns = columns.map((c) =>
      c.id === "name" ? { ...c, header: <span>Custom Name</span> } : c.id === "email" ? { ...c, header: <span>Custom Email</span>, sortIndicator: false } : c,
    );
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={customColumns} getRowId={(r) => r.id} className="h-[400px]" headerClickBehavior="sort" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameHeader = headerCells()[1]!;

    await userEvent.click(nameHeader);
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(nameHeader.querySelector(gridAttrSelector("sortIndicator"))).not.toBeNull();

    const emailHeader = headerCells()[2]!;
    await userEvent.click(emailHeader);
    expect(emailHeader).toHaveAttribute("aria-sort", "ascending");
    expect(emailHeader.querySelector(gridAttrSelector("sortIndicator"))).toBeNull();
  });

  it("'select' mode leaves a plain click selecting the column instead of sorting", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" headerClickBehavior="select" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameHeader = headerCells()[1]!;
    await userEvent.click(nameHeader);
    expect(nameHeader).not.toHaveAttribute("aria-sort", "ascending");
    const text = await copyText();
    expect(text.split("\n")).toHaveLength(20); // whole column copied = column-select applied, not sort
  });
});

describe("pinned-edge shadow", () => {
  it("appears only after horizontal scroll reveals content beneath the pinned-left group", async () => {
    const pinnedColumns = columns.map((c) => (c.id === "id" ? { ...c, pin: "start" as const } : c));
    await render(
      <div style={{ height: 400, width: 300 }}>
        <DataGrid data={makeRows(20)} columns={pinnedColumns} getRowId={(r) => r.id} className="h-[400px] w-75" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const shadow = document.querySelector<HTMLElement>(gridAttrSelector("pinShadow", "start"))!;
    expect(shadow).not.toBeNull();

    expect(getComputedStyle(shadow).opacity).toBe("0");

    grid.scrollLeft = 50;
    grid.dispatchEvent(new Event("scroll"));
    // the shadow's own transition-opacity means a short wait can sample mid-transition; the
    // data-scrolled-start attribute (the actual signal under test) flips synchronously with the
    // scroll event, so assert on that directly rather than waiting out the CSS transition.
    await vi.waitFor(() => expect(document.querySelector('[style*="--grid-row-height"]')).toHaveAttribute(GRID_ATTR.scrolledStart));
    await vi.waitFor(() => expect(getComputedStyle(shadow).opacity).toBe("1"));

    grid.scrollLeft = 0;
    grid.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(getComputedStyle(shadow).opacity).toBe("0"));
  });

  it("colors edge shadows from --grid-scroll-shadow and marks pinned-band shadows with data-pinned", async () => {
    const pinnedColumns = columns.map((c) => (c.id === "id" ? { ...c, pin: "start" as const } : c));
    await render(
      <div style={{ height: 400, width: 300, "--grid-scroll-shadow": "rgb(255, 0, 0)" } as React.CSSProperties}>
        <DataGrid data={makeRows(20)} columns={pinnedColumns} getRowId={(r) => r.id} className="h-[400px] w-75" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const shadow = (side: "start" | "end") => document.querySelector<HTMLElement>(gridAttrSelector("pinShadow", side))!;

    expect(shadow("start")).toHaveAttribute("data-pinned");
    expect(shadow("end")).not.toHaveAttribute("data-pinned");
    expect(getComputedStyle(shadow("end")).backgroundImage).toContain("rgb(255, 0, 0)");
    expect(getComputedStyle(shadow("start")).backgroundImage).not.toContain("rgb(255, 0, 0)");
  });

  it("draws column dividers from --grid-column-border, on the band side of right-pinned columns", async () => {
    const pinnedColumns = columns.map((c, i) => (i === columns.length - 1 ? { ...c, pin: "end" as const } : c));
    await render(
      <div style={{ height: 400, width: 300, "--grid-column-border": "rgb(0, 128, 0)" } as React.CSSProperties}>
        <DataGrid data={makeRows(20)} columns={pinnedColumns} getRowId={(r) => r.id} className="h-[400px] w-75" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const unpinned = getComputedStyle(document.querySelector<HTMLElement>(`[role="gridcell"]:not([data-pinned])`)!);
    const pinnedRight = getComputedStyle(document.querySelector<HTMLElement>(`[role="gridcell"]${gridAttrSelector("pinned", "end")}`)!);

    expect(unpinned.borderInlineEndWidth).toBe("1px");
    expect(unpinned.borderInlineEndColor).toBe("rgb(0, 128, 0)");
    expect(pinnedRight.borderInlineEndWidth).toBe("0px");
    expect(pinnedRight.borderInlineStartWidth).toBe("1px");
  });

  it("hints off-screen content at the grid edges even without pinned columns or rows", async () => {
    await render(
      <div style={{ height: 400, width: 300 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px] w-75" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const opacity = (side: "start" | "end" | "top" | "bottom") => getComputedStyle(document.querySelector<HTMLElement>(gridAttrSelector("pinShadow", side))!).opacity;

    await vi.waitFor(() => {
      expect(opacity("end")).toBe("1");
      expect(opacity("bottom")).toBe("1");
      expect(opacity("start")).toBe("0");
      expect(opacity("top")).toBe("0");
    });

    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    grid.scrollLeft = grid.scrollWidth;
    grid.scrollTop = grid.scrollHeight;
    grid.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => {
      expect(opacity("start")).toBe("1");
      expect(opacity("top")).toBe("1");
      expect(opacity("end")).toBe("0");
      expect(opacity("bottom")).toBe("0");
    });
  });
});

describe("density", () => {
  it("'compact' maps to a 28px row height", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" density="compact" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(gridCells()[0]!.getBoundingClientRect().height).toBeCloseTo(28, 0);
  });

  it("'default' maps to a 36px row height", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" density="default" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(gridCells()[0]!.getBoundingClientRect().height).toBeCloseTo(36, 0);
  });

  it("'comfortable' maps to a 44px row height", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" density="comfortable" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(gridCells()[0]!.getBoundingClientRect().height).toBeCloseTo(44, 0);
  });

  it("an explicit rowHeight prop overrides density", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" density="compact" rowHeight={60} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(gridCells()[0]!.getBoundingClientRect().height).toBeCloseTo(60, 0);
  });
});

describe("empty state", () => {
  it("renders labels.grid.emptyState's default ('No rows') when rowCount is 0", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(0)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.element(page.getByText("No rows")).toBeInTheDocument();
  });

  it("renders the no-results label when filtered down to zero rows (data is non-empty)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid
          data={makeRows(5)}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-[400px]"
          filterState={[{ columnId: "name", operator: "equals", value: "no-such-name" }]}
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.element(page.getByText("No results")).toBeInTheDocument();
  });

  it("a labels override renders the translated empty-state text", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGridProvider data={makeRows(0)} columns={columns} getRowId={(r) => r.id} labels={{ grid: { emptyState: "Keine Zeilen" } }}>
          <DataGridRoot className="h-[400px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.element(page.getByText("Keine Zeilen")).toBeInTheDocument();
  });

  it("renders a custom emptyState node instead of the default", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(0)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" emptyState={<span>Nothing here yet</span>} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.element(page.getByText("Nothing here yet")).toBeInTheDocument();
  });

  it("a button in a custom emptyState gets the pointer and its click", async () => {
    const onClick = vi.fn();
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(0)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" emptyState={<button type="button" onClick={onClick}>Clear filters</button>} />
      </div>,
    );
    const button = page.getByRole("button", { name: "Clear filters" });
    await expect.element(button).toBeInTheDocument();
    const rect = button.element().getBoundingClientRect();
    expect(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)).toBe(button.element());
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("the emptyState prop still wins even when a labels override is also present", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGridProvider data={makeRows(0)} columns={columns} getRowId={(r) => r.id} labels={{ grid: { emptyState: "Keine Zeilen" } }}>
          <DataGridRoot className="h-[400px]" emptyState={<span>Nothing here yet</span>}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.element(page.getByText("Nothing here yet")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Keine Zeilen");
  });
});

describe("resize handle position + hover affordance", () => {
  it("the handle's right edge sits within 2px of the header cell's right edge", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const headerRect = header.getBoundingClientRect();
    const handleRect = handle.getBoundingClientRect();
    expect(Math.abs(handleRect.right - headerRect.right)).toBeLessThanOrEqual(2);
  });

  it("shows the hover affordance only on hover, and marks data-resizing during an active drag", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    expect(handle).not.toHaveAttribute(GRID_ATTR.resizing);

    const before = getComputedStyle(handle, "::after").opacity;
    expect(Number(before)).toBe(0);
    await userEvent.hover(handle);
    await new Promise((r) => requestAnimationFrame(r));
    expect(handle.matches(":hover")).toBe(true);
    const hovered = getComputedStyle(handle, "::after").opacity;
    expect(Number(hovered)).toBeGreaterThan(0);

    const handleRect = handle.getBoundingClientRect();
    await handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: handleRect.left, clientY: handleRect.top }),
    );
    expect(handle).toHaveAttribute(GRID_ATTR.resizing);
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: handleRect.left + 20, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    expect(handle).not.toHaveAttribute(GRID_ATTR.resizing);
  });

  it("resize drag still works with the fixed handle position", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = headerCells()[0]!;
    const before = header.getBoundingClientRect().width;
    const handle = header.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const handleRect = handle.getBoundingClientRect();

    await handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: handleRect.left, clientY: handleRect.top }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: handleRect.left + 60, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    const after = headerCells()[0]!.getBoundingClientRect().width;
    expect(after).toBeGreaterThan(before + 40);
  });
});

describe("single drop indicator", () => {
  it("exactly one [data-grid-drop-indicator] exists during a reorder drag, starting at the boundary as in 2.1; the headers stay until the drop", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const idHeader = headerCells()[0]!;
    const emailHeader = headerCells()[2]!;
    const emailRect = emailHeader.getBoundingClientRect();
    const before = headerCells().map((cell) => cell.getBoundingClientRect().toJSON());

    const rect = idHeader.getBoundingClientRect();
    await idHeader.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerId: 1,
        clientX: emailRect.left + emailRect.width - 5,
        clientY: emailRect.top + emailRect.height / 2,
      }),
    );
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length).toBeGreaterThan(0);

    const indicators = document.querySelectorAll(gridAttrSelector("dropIndicator"));
    expect(indicators).toHaveLength(1);
    const indicatorRect = (indicators[0] as HTMLElement).getBoundingClientRect();
    // dropping after email (pointer near its right edge) -> boundary is email's right edge.
    // the 2.1 bar: 2px wide, starting at the boundary
    expect(indicatorRect.width).toBe(2);
    expect(Math.abs(indicatorRect.left - emailRect.right)).toBeLessThanOrEqual(0.5);
    expect(indicators[0]).toHaveAttribute("data-edge", "after");
    expect(headerCells().map((cell) => cell.getBoundingClientRect().toJSON())).toEqual(before);

    expect(document.querySelectorAll("[data-drop-before]")).toHaveLength(0);
    expect(document.querySelectorAll("[data-drop-after]")).toHaveLength(0);

    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
    await expect.poll(() => headerCells().map((cell) => cell.textContent)).toEqual(["Name", "Email", "ID", "Age"]);
  });

  it.each([
    ["before the first column", 1, 0, "before"],
    ["after the last column", 0, 3, "after"],
  ] as const)("keeps the line inside the grid %s", async (_name, from, to, edge) => {
    await render(<DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px] w-[440px]" enableColumnReorder />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const fromRect = headerCells()[from]!.getBoundingClientRect();
    const target = headerCells()[to]!.getBoundingClientRect();
    await headerCells()[from]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: fromRect.left + 10, clientY: fromRect.top + fromRect.height / 2 }));
    const x = edge === "before" ? target.left + 3 : target.right - 3;
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x, clientY: target.top + target.height / 2 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length).toBe(1);
    const line = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    expect(line.width).toBe(2);
    expect(line.left).toBeGreaterThanOrEqual(target.left - 0.5);
    expect(line.right).toBeLessThanOrEqual(target.right + 0.5);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length).toBe(0);
  });

  it("keeps the line clear of the marker header at the first column's start edge", async () => {
    await render(<DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px] w-[480px]" enableColumnReorder rowMarkers="number" />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const dataHeaders = () => headerCells().filter((cell) => cell.hasAttribute("data-column-id"));
    const fromRect = dataHeaders()[1]!.getBoundingClientRect();
    const target = dataHeaders()[0]!.getBoundingClientRect();
    await dataHeaders()[1]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: fromRect.left + 10, clientY: fromRect.top + fromRect.height / 2 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: target.left + 3, clientY: target.top + target.height / 2 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length).toBe(1);
    const line = document.querySelector(gridAttrSelector("dropIndicator"))!.getBoundingClientRect();
    // the opaque marker header paints above the header layer, so the line must start at its end edge
    const marker = document.querySelector(gridAttrSelector("markerHeader"))!.getBoundingClientRect();
    expect(line.left).toBeGreaterThanOrEqual(marker.right - 0.5);
    expect(line.right).toBeLessThanOrEqual(target.right);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await expect.poll(() => document.querySelectorAll(gridAttrSelector("dropIndicator")).length).toBe(0);
  });

  it("renders no drop indicator while not dragging", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(20)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" enableColumnReorder />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(document.querySelectorAll(gridAttrSelector("dropIndicator"))).toHaveLength(0);
  });
});

describe("column flex fill", () => {
  const flexColumns = defineColumns<Row>()([
    { id: "id", header: "ID", accessorKey: "id", type: "text", width: 80 },
    { id: "name", header: "Name", accessorKey: "name", type: "text", width: 100, flex: 1 },
    { id: "email", header: "Email", accessorKey: "email", type: "text", width: 120, flex: 2 },
    { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
  ] as const);

  it("grows flex columns so the last column's right edge fills the viewport", async () => {
    await render(
      <div style={{ height: 400, width: 976 }}>
        <DataGrid data={makeRows(20)} columns={flexColumns} getRowId={(r) => r.id} className="h-[400px] w-full" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const lastHeader = headerCells()[headerCells().length - 1]!;
    const gridRect = grid.getBoundingClientRect();
    const lastRect = lastHeader.getBoundingClientRect();
    // clientWidth excludes any scrollbar, so compare against the grid's own clientWidth-derived
    // right edge rather than its outer bounding rect (which can include the scrollbar gutter).
    const expectedRight = gridRect.left + grid.clientWidth;
    expect(Math.abs(lastRect.right - expectedRight)).toBeLessThanOrEqual(1);
  });

  it("keeps a resized flex column fixed and excluded from further redistribution", async () => {
    await render(
      <div style={{ height: 400, width: 976 }}>
        <DataGrid data={makeRows(20)} columns={flexColumns} getRowId={(r) => r.id} className="h-[400px] w-full" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameHeader = headerCells()[1]!; // "name", flex: 1
    const before = nameHeader.getBoundingClientRect().width;
    const handle = nameHeader.querySelector<HTMLElement>(gridAttrSelector("resizeHandle"))!;
    const handleRect = handle.getBoundingClientRect();

    await handle.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: handleRect.left, clientY: handleRect.top }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: handleRect.left - 30, clientY: handleRect.top }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await new Promise((r) => requestAnimationFrame(r));

    const after = headerCells()[1]!.getBoundingClientRect().width;
    expect(after).toBeLessThan(before);
  });

  it("pixel-math consistency: the active-cell ring aligns with a flexed column cell's bounding rect", async () => {
    await render(
      <div style={{ height: 400, width: 976 }}>
        <DataGrid data={makeRows(20)} columns={flexColumns} getRowId={(r) => r.id} className="h-[400px] w-full" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    // "email" (flex: 2) grew from its base width — select a cell inside it.
    const emailCell = gridCells().find((c) => c.getAttribute("data-column-id") === "email")!;
    await userEvent.click(emailCell);

    const ring = document.querySelector<HTMLElement>(gridAttrSelector("activeCellOverlay"))!;
    expect(ring).not.toBeNull();
    const cellRect = emailCell.getBoundingClientRect();
    const ringRect = ring.getBoundingClientRect();
    expect(Math.abs(ringRect.left - cellRect.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(ringRect.right - cellRect.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(ringRect.top - cellRect.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(ringRect.bottom - cellRect.bottom)).toBeLessThanOrEqual(1);
  });
});

describe("cell alignment", () => {
  type BoolRow = { id: string; active: boolean };
  const checkboxColumns = [
    { id: "active", header: "Active", accessorKey: "active", type: "checkbox" },
  ] as const;

  it("centers the checkbox input within the cell at default density", async () => {
    await render(
      <div style={{ height: 300 }}>
        <DataGrid
          data={[{ id: "1", active: true }]}
          columns={checkboxColumns}
          getRowId={(r: BoolRow) => r.id}
          className="h-[300px]"
          density="default"
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = document.querySelector<HTMLElement>('[role="gridcell"]')!;
    const input = cell.querySelector('[role="checkbox"]')!;
    const cellRect = cell.getBoundingClientRect();
    const inputRect = input.getBoundingClientRect();
    const cellCenterX = cellRect.left + cellRect.width / 2;
    const inputCenterX = inputRect.left + inputRect.width / 2;
    expect(Math.abs(inputCenterX - cellCenterX)).toBeLessThanOrEqual(2);
  });

  it("centers the checkbox input within the cell at comfortable density", async () => {
    await render(
      <div style={{ height: 300 }}>
        <DataGrid
          data={[{ id: "1", active: true }]}
          columns={checkboxColumns}
          getRowId={(r: BoolRow) => r.id}
          className="h-[300px]"
          density="comfortable"
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = document.querySelector<HTMLElement>('[role="gridcell"]')!;
    const input = cell.querySelector('[role="checkbox"]')!;
    const cellRect = cell.getBoundingClientRect();
    const inputRect = input.getBoundingClientRect();
    const cellCenterX = cellRect.left + cellRect.width / 2;
    const inputCenterX = inputRect.left + inputRect.width / 2;
    expect(Math.abs(inputCenterX - cellCenterX)).toBeLessThanOrEqual(2);
  });

  it("right-aligns number cell text near the cell's right edge", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const ageCell = gridCells().find((c) => c.getAttribute("data-column-id") === "age")!;
    const span = ageCell.querySelector("span")!;
    const cellRect = ageCell.getBoundingClientRect();
    const spanRect = span.getBoundingClientRect();
    // right-aligned text's own box hugs the cell's right edge (minus the cell's own padding).
    expect(cellRect.right - spanRect.right).toBeLessThan(12);
  });

  it("leaves text cells left-aligned (unchanged)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const nameCell = gridCells().find((c) => c.getAttribute("data-column-id") === "name")!;
    const span = nameCell.querySelector("span")!;
    expect(getComputedStyle(span).textAlign).toBe("start");
  });
});
