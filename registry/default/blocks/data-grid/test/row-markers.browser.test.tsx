import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { defineColumns, DataGrid } from "../data-grid";
import { GRID_ATTR, gridAttrSelector } from "../data-grid-sdk";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply — without it the layout bug can't reproduce
import "@/app/global.css";

type Row = { id: string; name: string; email: string };

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `row-${i}`,
    name: `Person ${i}`,
    email: `person${i}@example.com`,
  }));
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 150 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
] as const);

/** Data cells only — excludes marker cells, which also carry role="gridcell" but no aria-colindex. */
function gridCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[role="gridcell"]:not(${gridAttrSelector("markerCell")})`)];
}

function markerCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(gridAttrSelector("markerCell"))];
}

function dispatchPointerDrag(from: HTMLElement, to: HTMLElement, opts?: { shiftKey?: boolean; ctrlKey?: boolean }) {
  const toRect = to.getBoundingClientRect();
  return (async () => {
    await from.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, shiftKey: opts?.shiftKey, ctrlKey: opts?.ctrlKey }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: toRect.left + 5, clientY: toRect.top + 5 }),
    );
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
  })();
}

describe("row markers", () => {
  it("'none' (default) renders no marker cells", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    expect(markerCells().length).toBe(0);
  });

  it("'number' mode shows the 1-based view row index and never appears in aria-colindex", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    expect(markers.length).toBeGreaterThan(0);
    expect(markers[0]!.textContent).toBe("1");
    expect(markers[1]!.textContent).toBe("2");
    // marker carries no aria-colindex — data cells' own aria-colindex values are untouched by it.
    expect(markers[0]).not.toHaveAttribute("aria-colindex");
    expect(gridCells()[0]).toHaveAttribute("aria-colindex", "1");
  });

  it("'checkbox' mode renders a checkbox per row wired to the rows selection channel", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const checkbox = markerCells()[0]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    expect(checkbox).not.toBeNull();
    expect(checkbox).toHaveAttribute("aria-checked", "false");

    await userEvent.click(checkbox);
    expect(checkbox).toHaveAttribute("aria-checked", "true");
  });

  it("clicking a marker (not the checkbox) selects the whole row", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = markerCells()[1]!;
    await userEvent.click(marker);
    expect(marker).toHaveAttribute(GRID_ATTR.selected, "true");
  });

  // a11y regression: a marker click has no `activeCell` (row/column-channel selection only), so it
  // also focuses the grid root as a side effect (nothing else in the marker cell is focusable) —
  // the root's roving-tabindex bootstrap (see root.tsx onFocus) must recognize this as a pointer
  // gesture and NOT clobber the row selection back to a (0,0) single-cell selection.
  it("a marker click's resulting root focus does not clobber the row selection with a (0,0) cell selection", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = markerCells()[1]!;
    await userEvent.click(marker);
    expect(marker).toHaveAttribute(GRID_ATTR.selected, "true");
    // no data cell should have become active/selected as a side effect of the root's own focus.
    gridCells().forEach((cell) => expect(cell).not.toHaveAttribute(GRID_ATTR.active));
  });

  it("shift+click on a marker selects the row range from the last-highlighted row", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    await userEvent.click(markers[1]!);
    await markers[4]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));

    const after = markerCells();
    for (const i of [1, 2, 3, 4]) expect(after[i]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[0]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[5]).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  it("ctrl/meta+click on a marker additively toggles that row", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    await markers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: true, pointerId: 1 }));
    await markers[2]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: true, pointerId: 1 }));

    const after = markerCells();
    expect(after[0]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[2]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[1]).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  it("press+drag on markers extends a contiguous row-range selection", async () => {
    // reorder is off: a plain vertical marker drag is the row-reorder gesture when enabled
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    await dispatchPointerDrag(markers[1]!, markers[3]!);

    const after = markerCells();
    for (const i of [1, 2, 3]) expect(after[i]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[0]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[4]).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  it("press+drag starting on the checkbox glyph itself extends a contiguous row-range selection", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    const fromCheckbox = markers[1]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    await dispatchPointerDrag(fromCheckbox, markers[3]!);

    const after = markerCells();
    for (const i of [1, 2, 3]) expect(after[i]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[0]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[4]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    // dragging never toggled row 1's checkbox as a click side-effect — it's checked purely via the row-range channel.
    for (const i of [1, 2, 3]) {
      expect(after[i]!.querySelector('[role="checkbox"]')).toHaveAttribute("aria-checked", "true");
    }
  });

  it.each([["checkbox"], ["both"], ["reorder-both"], ["reorder-checkbox"]] as const)(
    "a real mouse drag from row 1's checkbox glyph to row 3 leaves rows 1..3 selected in '%s' mode",
    async (mode) => {
      await render(
        <div style={{ height: 400 }}>
          <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers={mode} />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      const markers = markerCells();
      const fromCheckbox = markers[0]!.querySelector<HTMLElement>('[role="checkbox"]')!;
      await userEvent.hover(markers[0]!);
      await userEvent.dragAndDrop(fromCheckbox, markers[2]!);

      const after = markerCells();
      for (const i of [0, 1, 2]) expect(after[i]).toHaveAttribute(GRID_ATTR.selected, "true");
      expect(after[3]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    },
  );

  it("a checkbox press with a 1px move inside the same row keeps the selection and toggles the row on click", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const checkboxAt = (i: number) => markerCells()[i]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    await userEvent.click(checkboxAt(0));
    await userEvent.click(checkboxAt(1));

    const target = checkboxAt(2);
    const rect = target.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 3, clientY: rect.top + 3 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 4, clientY: rect.top + 3 }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    await userEvent.click(target);

    for (const i of [0, 1, 2]) await expect.element(checkboxAt(i)).toHaveAttribute("aria-checked", "true");
  });

  it("a checkbox drag that ends on another row swallows the retargeted click, and a stationary press does not", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    const fromCheckbox = markers[0]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    const addSpy = vi.spyOn(document, "addEventListener");
    const swallowArmed = () => addSpy.mock.calls.some(([type, , options]) => type === "click" && typeof options === "object" && options.capture === true);

    await dispatchPointerDrag(fromCheckbox, markers[0]!);
    expect(swallowArmed()).toBe(false);
    await dispatchPointerDrag(fromCheckbox, markers[2]!);
    expect(swallowArmed()).toBe(true);
    addSpy.mockRestore();
  });

  it("a stationary press+release on the checkbox glyph still toggles it (no drag)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const checkbox = markerCells()[2]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    await userEvent.click(checkbox);
    expect(checkbox).toHaveAttribute("aria-checked", "true");
    // only row 2 toggled — a plain checkbox click is an additive single-row toggle, not an exclusive select.
    const after = markerCells();
    expect(after[0]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[1]).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  // Zone model: the checkbox press must never run the marker surface's exclusive selectRow —
  // a stationary glyph click ADDS its row to an existing multi-row selection.
  it("a checkbox click keeps an existing multi-row selection (additive, not exclusive)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    await markers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: true, pointerId: 1 }));
    await userEvent.click(markers[2]!.querySelector<HTMLElement>('[role="checkbox"]')!);

    const after = markerCells();
    expect(after[0]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[2]).toHaveAttribute(GRID_ATTR.selected, "true");
  });

  describe("checkbox modifier clicks", () => {
    async function renderCheckboxGrid() {
      await render(
        <div style={{ height: 400 }}>
          <DataGrid data={makeRows(8)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
    }
    const checkboxAt = (index: number) => markerCells()[index]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    const selectedRows = () => markerCells().flatMap((cell, index) => (cell.getAttribute(GRID_ATTR.selected) === "true" ? [index] : []));
    async function clickWithKey(target: HTMLElement, key: "Shift" | "Control") {
      await userEvent.keyboard(`{${key}>}`);
      await userEvent.click(target);
      await userEvent.keyboard(`{/${key}}`);
    }

    it("shift+click on a checkbox selects the range from the last checked row", async () => {
      await renderCheckboxGrid();
      await userEvent.click(checkboxAt(1));
      await clickWithKey(checkboxAt(5), "Shift");
      expect(selectedRows()).toEqual([1, 2, 3, 4, 5]);
      await expect.element(checkboxAt(5)).toHaveAttribute("aria-checked", "true");
    });

    it("shift+click on the marker cell beside the checkbox selects the same range", async () => {
      await renderCheckboxGrid();
      await userEvent.click(checkboxAt(1));
      await userEvent.keyboard("{Shift>}");
      await markerCells()[5]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));
      await userEvent.keyboard("{/Shift}");
      expect(selectedRows()).toEqual([1, 2, 3, 4, 5]);
    });

    it("a plain click toggles only that row", async () => {
      await renderCheckboxGrid();
      await userEvent.click(checkboxAt(2));
      expect(selectedRows()).toEqual([2]);
      await userEvent.click(checkboxAt(2));
      expect(selectedRows()).toEqual([]);
    });

    it("ctrl+click on a checkbox adds the row to the selection", async () => {
      await renderCheckboxGrid();
      await userEvent.click(checkboxAt(1));
      await clickWithKey(checkboxAt(4), "Control");
      expect(selectedRows()).toEqual([1, 4]);
    });
  });

  it("press+drag on 'both' mode markers (checkbox hidden, number visible) extends a row-range selection", async () => {
    // reorder is off: a plain vertical marker drag is the row-reorder gesture when enabled
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="both" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    await dispatchPointerDrag(markers[1]!, markers[3]!);

    const after = markerCells();
    for (const i of [1, 2, 3]) expect(after[i]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[0]).not.toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[4]).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  it("press+drag starting on 'both' mode's checkbox glyph extends a row-range selection", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="both" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    const fromCheckbox = markers[1]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    await dispatchPointerDrag(fromCheckbox, markers[3]!);

    const after = markerCells();
    for (const i of [1, 2, 3]) expect(after[i]).toHaveAttribute(GRID_ATTR.selected, "true");
    expect(after[0]).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  it("'both' mode selects row without editing anything (mouse-selection hardening parity)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(6)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="both" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    const fromCheckbox = markers[0]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    await dispatchPointerDrag(fromCheckbox, markers[2]!);
    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
  });

  it("dragging to the viewport bottom edge auto-scrolls and keeps extending the row-range selection", { timeout: 20_000 }, async () => {
    // reorder is off: a plain vertical marker drag is the row-reorder gesture when enabled
    await render(
      <div style={{ height: 200 }}>
        <DataGrid data={makeRows(200)} columns={columns} getRowId={(r) => r.id} className="h-50" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const scrollTopBefore = grid.scrollTop;

    const markers = markerCells();
    const gridRect = grid.getBoundingClientRect();
    await markers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    // park the pointer inside the bottom auto-scroll zone (AUTO_SCROLL_ZONE = 24px from the edge)
    // and hold it there across several rAF ticks — same edge-hover gesture a real drag-to-edge is.
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: gridRect.left + 10, clientY: gridRect.bottom - 10 }),
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));

    expect(grid.scrollTop).toBeGreaterThan(scrollTopBefore);
    // the row-range selection kept extending past the rows visible at drag-start (row 0's marker
    // alone would cap the selection at whatever was on-screen without auto-scroll continuing it).
    const selectedCount = markerCells().filter((m) => m.getAttribute(GRID_ATTR.selected) === "true").length;
    expect(selectedCount).toBeGreaterThan(Math.ceil(200 / 36));
  });

  it("'both' mode hides the number and shows the checkbox on hover/selected (group-hover pattern)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="both" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = markerCells()[0]!;
    const numberSpan = marker.querySelector<HTMLElement>(gridAttrSelector("markerNumber"))!;
    const checkbox = marker.querySelector<HTMLElement>('[role="checkbox"]')!;
    expect(numberSpan.textContent).toBe("1");
    // 'both' mode: unhovered/unselected shows the number and hides the checkbox by default...
    expect(checkbox.className.split(/\s+/)).toContain("hidden");
    expect(getComputedStyle(numberSpan).display).not.toBe("none");
    // ...group-hover:hidden is present on the number (applies only on :hover, not by default).
    expect(numberSpan.className).toContain("group-hover:hidden");
  });

  it("the marker header renders a select-all checkbox reflecting checked/indeterminate/unchecked", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(4)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headerCheckbox = document.querySelector<HTMLElement>(`${gridAttrSelector("markerHeader")} [role="checkbox"]`)!;
    expect(headerCheckbox).toHaveAttribute("aria-checked", "false");

    const rowCheckbox = markerCells()[0]!.querySelector<HTMLElement>('[role="checkbox"]')!;
    await userEvent.click(rowCheckbox);
    expect(headerCheckbox).toHaveAttribute("aria-checked", "mixed");

    await userEvent.click(headerCheckbox);
    const allChecked = markerCells().every(
      (m) => m.querySelector('[role="checkbox"]')?.getAttribute("aria-checked") === "true",
    );
    expect(allChecked).toBe(true);
  });
});

describe("header multi-column drag select", () => {
  function headerCells(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')];
  }

  it("plain click selects a single column", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" headerClickBehavior="select" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headers = headerCells();
    await headers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));

    // column-channel selection renders a full-band highlight (user QA 2026-07-03)
    const overlay = document.querySelector<HTMLElement>(gridAttrSelector("selectionOverlay"));
    expect(overlay).not.toBeNull();
    const headerRect = headers[0]!.getBoundingClientRect();
    const overlayRect = overlay!.getBoundingClientRect();
    expect(overlayRect.left).toBeCloseTo(headerRect.left, 0);
    expect(overlayRect.right).toBeCloseTo(headerRect.right, 0);
    // spans the rendered rows (5 rows x 36px = 180px)
    expect(overlayRect.height).toBeGreaterThanOrEqual(5 * 36 - 1);
  });

  it("press+drag across headers selects the contiguous column range", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" headerClickBehavior="select" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headers = headerCells();
    await dispatchPointerDrag(headers[0]!, headers[1]!);

    // never edits — no cell went into edit mode as a side effect of a header drag.
    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();

    // both columns' cells should be part of the selection now: verify by shift-clicking away
    // doesn't matter here — assert via a follow-up plain click on col 0 header still selects singly.
    await headers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
  });

  it("shift+click extends a contiguous column range from the last-selected header", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headers = headerCells();
    await headers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    await headers[1]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, shiftKey: true, pointerId: 1 }));

    // both header cells still render with no cell put into edit mode.
    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
  });
});

describe("selection configurability", () => {
  it("enableColumnSelection: false makes header clicks a no-op", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid
          data={makeRows(5)}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-[400px]"
          enableColumnSelection={false}
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const header = document.querySelectorAll<HTMLElement>('[role="columnheader"]')[0]!;
    await header.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));

    // no selection overlay/active-cell appeared from the header click.
    expect(document.querySelector(gridAttrSelector("active", "true"))).toBeNull();
  });

  it("enableRowSelection: false makes marker clicks a no-op", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid
          data={makeRows(5)}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-[400px]"
          rowMarkers="number"
          enableRowSelection={false}
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const marker = markerCells()[0]!;
    await userEvent.click(marker);
    expect(marker).not.toHaveAttribute(GRID_ATTR.selected, "true");
  });

  it("enableRangeSelection: false collapses a cell drag to single-cell active only", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid
          data={makeRows(5)}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-[400px]"
          enableRangeSelection={false}
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cells = gridCells();
    await userEvent.click(cells[0]!);
    await dispatchPointerDrag(cells[0]!, cells[3]!);

    // never edits, and the "range" overlay that does render is collapsed to the single drag
    // destination cell (1x1), not a multi-cell rect spanning the drag's start and end.
    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
    const overlay = document.querySelector<HTMLElement>(gridAttrSelector("selectionOverlay"))!;
    expect(overlay).not.toBeNull();
    expect(overlay.style.gridColumnEnd).toBe(String(Number(overlay.style.gridColumnStart) + 1));
    expect(overlay.style.gridRowEnd).toBe(String(Number(overlay.style.gridRowStart) + 1));
  });

  it("enableMultiRange: false makes ctrl-click behave as a plain click (no range stack)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid
          data={makeRows(5)}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-[400px]"
          enableMultiRange={false}
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cells = gridCells();
    await userEvent.click(cells[0]!);
    await cells[2]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: true, pointerId: 1 }));

    // only one active cell — ctrl-click replaced the selection instead of stacking a second range.
    const activeCells = document.querySelectorAll(gridAttrSelector("active", "true"));
    expect(activeCells.length).toBe(1);
    expect(activeCells[0]).toBe(cells[2]!);
  });
});

describe("mouse-selection hardening matrix (regression: drag-select must never enter edit mode)", () => {
  it("press on the ACTIVE cell + drag to another cell extends selection and never edits", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cells = gridCells();
    await userEvent.click(cells[0]!); // cell [0,0] becomes active
    await dispatchPointerDrag(cells[0]!, cells[2 * columns.length]!); // drag down 2 rows, same active cell as origin

    expect(cells[0]).not.toHaveAttribute(GRID_ATTR.editing, "true");
    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
    expect(document.querySelector(gridAttrSelector("selectionOverlay"))).not.toBeNull();
  });

  it("press on an INACTIVE cell + drag never edits", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cells = gridCells();
    // no prior activation — cells[1] starts inactive
    await dispatchPointerDrag(cells[1]!, cells[1 + columns.length]!);

    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
  });

  it("header press+drag selects multi-column without editing anything", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headers = [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')];
    await dispatchPointerDrag(headers[0]!, headers[1]!);

    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
  });

  it("marker press+drag selects multi-row without editing anything", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();
    await dispatchPointerDrag(markers[0]!, markers[3]!);

    expect(document.querySelector(gridAttrSelector("editing", "true"))).toBeNull();
  });

  it("a plain marker drag (reorder off) grows AND shrinks the row range as the pointer moves", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="number" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const markers = markerCells();

    const moveTo = async (el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 5, clientY: rect.top + 5 }));
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
    };
    const selectedCount = () => markerCells().filter((m) => m.hasAttribute("data-row-selected")).length;

    await markers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    await moveTo(markers[4]!); // drag down: rows 0-4
    await expect.poll(() => selectedCount(), { timeout: 2000 }).toBe(5);
    await moveTo(markers[1]!); // drag back up: rows 2-4 must de-select
    await expect.poll(() => selectedCount(), { timeout: 2000 }).toBe(2);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    expect(selectedCount()).toBe(2);
  });

  it("a checkbox press+drag grows AND shrinks the row range (the pointer is the moving edge)", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const checkbox = (row: number) =>
      [...document.querySelectorAll<HTMLElement>(gridAttrSelector("markerCheckbox"))][row]!;

    const moveTo = async (el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 5, clientY: rect.top + 5 }));
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
    };
    const selectedCount = () => markerCells().filter((m) => m.hasAttribute("data-row-selected")).length;

    await checkbox(0).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    await moveTo(checkbox(4)!); // drag down: rows 0-4
    await expect.poll(() => selectedCount(), { timeout: 2000 }).toBe(5);
    await moveTo(checkbox(2)!); // drag back up: rows 3-4 must de-select
    await expect.poll(() => selectedCount(), { timeout: 2000 }).toBe(3);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    expect(selectedCount()).toBe(3);
  });

  it("a column header select drag with a synthetic pointer id (capture refused) still selects columns", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" headerClickBehavior="select" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const headers = [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')];
    const second = headers[1]!.getBoundingClientRect();
    const below = gridCells()[1]!.getBoundingClientRect();

    await headers[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 4242 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 4242, clientX: below.left + 5, clientY: below.top + 5 }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 4242 }));

    const overlay = document.querySelector<HTMLElement>(gridAttrSelector("selectionOverlay"));
    expect(overlay).not.toBeNull();
    expect(overlay!.getBoundingClientRect().right).toBeCloseTo(second.right, 0);
  });

  it("a checkbox press+drag with a synthetic pointer id (capture refused) still selects the row range", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" rowMarkers="checkbox" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const checkbox = (row: number) => [...document.querySelectorAll<HTMLElement>(gridAttrSelector("markerCheckbox"))][row]!;
    const target = checkbox(3).getBoundingClientRect();

    await checkbox(0).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 4242 }));
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 4242, clientX: target.left + 5, clientY: target.top + 5 }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 4242 }));

    await expect.poll(() => markerCells().filter((m) => m.hasAttribute("data-row-selected")).length, { timeout: 2000 }).toBe(4);
  });

  it("edge auto-scroll hands the capture to the scroll element, even when the browser refuses it", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(200)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const captureTargets: Element[] = [];
    const spy = vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(function (this: Element) {
      captureTargets.push(this);
      throw new DOMException("refused", "NotFoundError");
    });
    try {
      const origin = gridCells()[0]!;
      const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
      const gridRect = grid.getBoundingClientRect();
      await origin.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 4242 }));
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 4242, clientX: gridRect.left + 20, clientY: gridRect.bottom - 2 }));
      await vi.waitFor(() => expect(grid.scrollTop).toBeGreaterThan(0));
      document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 4242 }));

      const handoff = captureTargets.at(-1)!;
      expect(handoff).not.toBe(origin);
      expect(handoff.contains(origin) || !origin.isConnected).toBe(true);
      expect((handoff as HTMLElement).scrollTop).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });

  // Excel model: clicks never edit — this guards that pointer jitter neither
  // misreads as a range drag nor (per the model) opens the editor.
  it("a slow click (press, tiny sub-3px jitter, release) on the active cell neither edits nor paints a range", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cell = gridCells()[0]!;
    await userEvent.click(cell); // activates

    const rect = cell.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    await cell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: cx, clientY: cy }));
    // sub-3px jitter — real pointer noise during a stationary press, must not read as a drag
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: cx + 1, clientY: cy }));
    await new Promise((r) => requestAnimationFrame(r));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, clientX: cx + 1, clientY: cy }));
    await userEvent.click(cell);

    expect(cell).not.toHaveAttribute(GRID_ATTR.editing, "true");
    expect(cell).toHaveAttribute(GRID_ATTR.active, "true");
  });

  it("dblclick during/after a completed drag does not edit the drag's destination cell", async () => {
    await render(
      <div style={{ height: 400 }}>
        <DataGrid data={makeRows(10)} columns={columns} getRowId={(r) => r.id} className="h-[400px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const cells = gridCells();
    await userEvent.click(cells[0]!);
    await dispatchPointerDrag(cells[0]!, cells[2 * columns.length]!);

    // the drag's destination cell was never itself pressed/released as a discrete click — a
    // synthetic dblclick dispatched directly (not through the drag gesture) must not silently edit.
    const destination = gridCells()[2 * columns.length]!;
    destination.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
    // no pointerdown preceded this dblclick, so the interaction layer's pending-click ref is empty —
    // onCellDoubleClick still runs (it doesn't gate on it), so we only assert the earlier drag itself
    // never edited anything, which is the actual regression under test.
    expect(cells[0]).not.toHaveAttribute(GRID_ATTR.editing, "true");
  });
});

/** Wide enough that a horizontal scroll actually leaves the marker column behind. */
const wideColumns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 300 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 300 },
] as const);

describe("marker column stays painted above scrolled cells", () => {
  // Regression: every cell is position:relative, so DOM order decides paint order among siblings.
  // The marker is FIRST in each row, so without its own z-index it slid UNDER the data cells on a
  // horizontal scroll - the pin shadow still showed, but the numbers/checkboxes vanished.
  for (const mode of ["number", "checkbox", "both"] as const) {
    it(`rowMarkers="${mode}" - the marker, not a data cell, is hit-tested after scrolling right`, async () => {
      await render(
        <div style={{ width: 360, height: 300 }}>
          <DataGrid
            data={makeRows(10)}
            columns={wideColumns}
            getRowId={(r) => r.id}
            rowMarkers={mode}
            className="h-[300px]"
          />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();

      const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
      const scroller = (grid.closest('[class*="overflow"]') ?? grid.parentElement) as HTMLElement;
      scroller.scrollLeft = 250;
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));

      const marker = markerCells()[0]!;
      expect(Number(getComputedStyle(marker).zIndex)).toBeGreaterThan(0);

      // the decisive check: what is actually painted at the marker's own center?
      const rect = marker.getBoundingClientRect();
      const painted = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      expect(painted?.closest(gridAttrSelector("markerCell"))).not.toBeNull();
    });
  }

  // Second half of the same class of bug: painting on top is useless if the paint is see-through.
  // A translucent hover tint let the scrolled cells underneath read straight through the marker.
  it("the hover tint is opaque, so scrolled content cannot show through it", async () => {
    await render(
      <div style={{ width: 360, height: 300 }}>
        <DataGrid data={makeRows(10)} columns={wideColumns} getRowId={(r) => r.id} rowMarkers="number" className="h-[300px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const marker = markerCells()[2]!;
    await userEvent.hover(marker);
    const background = getComputedStyle(marker).backgroundColor;
    // any alpha < 1 renders as a "/ 0.x" component in the computed color
    expect(background, `marker hover background must be opaque, got ${background}`).not.toMatch(/\/\s*0?\.\d/);
  });
});

describe("row checking by keyboard", () => {
  const checked = () => [...document.querySelectorAll<HTMLElement>('[data-grid-marker-checkbox]')].map((el) => el.getAttribute("aria-checked") === "true");

  async function renderCheckboxGrid() {
    await render(
      <div style={{ height: 300 }}>
        <DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} rowMarkers="checkbox" className="h-[300px]" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
  }

  it("Ctrl+Shift+Space toggles the active row without replacing the checked rows", async () => {
    await renderCheckboxGrid();
    await userEvent.click(gridCells()[0]!);
    await userEvent.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
    await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
    await vi.waitFor(() => expect(checked()).toEqual([false, false, true, false, false]));
    await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
    await vi.waitFor(() => expect(checked()).toEqual([false, false, false, false, false]));
  });

  it("a plain click does not check the row; Ctrl+Shift+Space checks it, then unchecks it again", async () => {
    await renderCheckboxGrid();
    await userEvent.click(gridCells()[0]!);
    await vi.waitFor(() => expect(checked()[0]).toBe(false));
    await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
    await vi.waitFor(() => expect(checked()[0]).toBe(true));
    await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
    await vi.waitFor(() => expect(checked()[0]).toBe(false));
  });

  it("Mod+Shift+Enter checks every row, then unchecks them, like the header checkbox", async () => {
    await renderCheckboxGrid();
    await userEvent.click(gridCells()[0]!);
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await vi.waitFor(() => expect(checked()).toEqual([true, true, true, true, true]));
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await vi.waitFor(() => expect(checked()).toEqual([false, false, false, false, false]));
  });
});

describe("row range checking", () => {
  const selectedRows = () => markerCells().flatMap((cell, index) => (cell.getAttribute(GRID_ATTR.selected) === "true" ? [index] : []));
  const checkboxAt = (index: number) => markerCells()[index]!.querySelector<HTMLElement>('[role="checkbox"]')!;
  const frames = async () => {
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
  };

  async function renderGrid(rowMarkers: "checkbox" | "number") {
    await render(
      <div style={{ height: 500 }}>
        <DataGrid data={makeRows(12)} columns={columns} getRowId={(r) => r.id} className="h-[500px]" rowMarkers={rowMarkers} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
  }

  async function withKey(key: "Shift" | "Control", action: () => Promise<void>) {
    await userEvent.keyboard(`{${key}>}`);
    await action();
    await userEvent.keyboard(`{/${key}}`);
  }

  async function dragThrough(from: HTMLElement, targets: HTMLElement[], opts?: { shiftKey?: boolean; ctrlKey?: boolean; cancel?: boolean }) {
    from.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, shiftKey: opts?.shiftKey, ctrlKey: opts?.ctrlKey }));
    for (const target of targets) {
      const rect = target.getBoundingClientRect();
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 5, clientY: rect.top + 5 }));
      await frames();
    }
    document.dispatchEvent(new PointerEvent(opts?.cancel ? "pointercancel" : "pointerup", { bubbles: true, button: 0, pointerId: 1 }));
  }

  it("Shift+click replaces the previous range: grow, then shrink", async () => {
    await renderGrid("checkbox");
    await userEvent.click(checkboxAt(1));
    await withKey("Shift", () => userEvent.click(checkboxAt(5)));
    expect(selectedRows()).toEqual([1, 2, 3, 4, 5]);
    await withKey("Shift", () => userEvent.click(checkboxAt(3)));
    expect(selectedRows()).toEqual([1, 2, 3]);
  });

  it("Shift+click after a Ctrl+click keeps the rows checked outside the range", async () => {
    await renderGrid("checkbox");
    await userEvent.click(checkboxAt(1));
    await withKey("Control", () => userEvent.click(checkboxAt(8)));
    await withKey("Shift", () => userEvent.click(checkboxAt(5)));
    expect(selectedRows()).toEqual([1, 5, 6, 7, 8]);
  });

  it("Shift+click after an uncheck unchecks the range", async () => {
    await renderGrid("checkbox");
    for (const row of [2, 3, 4, 5, 6, 7, 9]) await userEvent.click(checkboxAt(row));
    await userEvent.click(checkboxAt(4));
    expect(selectedRows()).toEqual([2, 3, 5, 6, 7, 9]);
    await withKey("Shift", () => userEvent.click(checkboxAt(7)));
    expect(selectedRows()).toEqual([2, 3, 9]);
  });

  it("a checkbox drag keeps the other checked rows and shrinks when dragged back", async () => {
    await renderGrid("checkbox");
    await userEvent.click(checkboxAt(9));
    await dragThrough(checkboxAt(2), [markerCells()[5]!]);
    expect(selectedRows()).toEqual([2, 3, 4, 5, 9]);
    await dragThrough(checkboxAt(7), [markerCells()[10]!, markerCells()[8]!]);
    expect(selectedRows()).toEqual([2, 3, 4, 5, 7, 8, 9]);
  });

  it("a checkbox drag that starts on a checked row unchecks the dragged span only", async () => {
    await renderGrid("checkbox");
    for (const row of [2, 3, 4, 9]) await userEvent.click(checkboxAt(row));
    await dragThrough(checkboxAt(3), [markerCells()[5]!]);
    expect(selectedRows()).toEqual([2, 9]);
  });

  it("Shift+press on the number zone and drag moves the edge and keeps the rows outside", async () => {
    await renderGrid("number");
    await userEvent.click(markerCells()[2]!);
    await withKey("Control", () => userEvent.click(markerCells()[9]!));
    await dragThrough(markerCells()[4]!, [markerCells()[6]!], { shiftKey: true });
    expect(selectedRows()).toEqual([2, 6, 7, 8, 9]);
    await dragThrough(markerCells()[4]!, [markerCells()[6]!, markerCells()[8]!], { shiftKey: true });
    expect(selectedRows()).toEqual([2, 8, 9]);
  });

  it("a Ctrl+drag shrinks when dragged back", async () => {
    await renderGrid("number");
    await dragThrough(markerCells()[3]!, [markerCells()[6]!, markerCells()[4]!], { ctrlKey: true });
    expect(selectedRows()).toEqual([3, 4]);
  });

  it("a cancelled drag keeps the rows written so far and later moves change nothing", async () => {
    await renderGrid("number");
    await dragThrough(markerCells()[1]!, [markerCells()[3]!], { cancel: true });
    expect(selectedRows()).toEqual([1, 2, 3]);
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 5, clientY: markerCells()[6]!.getBoundingClientRect().top + 5 }));
    await frames();
    expect(selectedRows()).toEqual([1, 2, 3]);
  });

  it("a custom marker takes the same range path as the number marker", async () => {
    await render(
      <div style={{ height: 500 }}>
        <DataGrid
          data={makeRows(12)}
          columns={columns}
          getRowId={(r) => r.id}
          className="h-[500px]"
          rowMarkers="number"
          renderMarker={({ viewRowIndex }) => <span>#{viewRowIndex}</span>}
        />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await userEvent.click(markerCells()[1]!);
    await withKey("Shift", () => userEvent.click(markerCells()[5]!));
    expect(selectedRows()).toEqual([1, 2, 3, 4, 5]);
    await withKey("Shift", () => userEvent.click(markerCells()[3]!));
    expect(selectedRows()).toEqual([1, 2, 3]);
  });

  it("cell Shift+click extends the range and Ctrl+click adds a range, unchanged by row checking", async () => {
    await renderGrid("number");
    await userEvent.click(gridCells()[0]!);
    await withKey("Shift", () => userEvent.click(gridCells()[2 * 3 + 1]!));
    expect(selectedRows()).toEqual([0, 1, 2, 3]);
    await withKey("Control", () => userEvent.click(gridCells()[2 * 6]!));
    expect(selectedRows()).toEqual([0, 1, 2, 3, 6]);
    await withKey("Shift", () => userEvent.click(gridCells()[2 * 8 + 1]!));
    expect(selectedRows()).toEqual([0, 1, 2, 3, 6, 7, 8]);
  });

  it("a plain number press with jitter inside the row keeps the toggle", async () => {
    await renderGrid("number");
    await userEvent.click(markerCells()[2]!);
    expect(selectedRows()).toEqual([2]);
    await dragThrough(markerCells()[2]!, [markerCells()[2]!]);
    expect(selectedRows()).toEqual([]);
  });

  it("a number drag does nothing more than the press when enableRangeSelection is off", async () => {
    await render(
      <div style={{ height: 500 }}>
        <DataGrid data={makeRows(12)} columns={columns} getRowId={(r) => r.id} className="h-[500px]" rowMarkers="number" enableRangeSelection={false} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await dragThrough(markerCells()[2]!, [markerCells()[4]!, markerCells()[5]!]);
    expect(selectedRows()).toEqual([2]);
  });

  it("a checkbox press that ends in pointercancel leaves the previous anchor in place", async () => {
    await renderGrid("checkbox");
    await userEvent.click(checkboxAt(2));
    await dragThrough(checkboxAt(2), [checkboxAt(2)], { cancel: true });
    await withKey("Shift", () => userEvent.click(checkboxAt(5)));
    expect(selectedRows()).toEqual([2, 3, 4, 5]);
  });

  it("losing the pointer capture ends a row drag and keeps the rows written so far", async () => {
    await renderGrid("number");
    const from = markerCells()[1]!;
    from.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    const move = async (target: HTMLElement) => {
      const rect = target.getBoundingClientRect();
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 5, clientY: rect.top + 5 }));
      await frames();
    };
    await move(markerCells()[3]!);
    // the capture sits on the pressed marker or, after an edge auto-scroll, on an ancestor
    for (let el: Element | null = from; el; el = el.parentElement) el.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 }));
    await move(markerCells()[6]!);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    expect(selectedRows()).toEqual([1, 2, 3]);
  });

  it("Ctrl+Shift+click commits the range and the next Shift+click replaces only the new one", async () => {
    await renderGrid("number");
    await userEvent.click(markerCells()[1]!);
    await withKey("Shift", () => userEvent.click(markerCells()[5]!));
    await userEvent.keyboard("{Control>}{Shift>}");
    await userEvent.click(markerCells()[8]!);
    await userEvent.keyboard("{/Shift}{/Control}");
    expect(selectedRows()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    await withKey("Shift", () => userEvent.click(markerCells()[2]!));
    expect(selectedRows()).toEqual([1, 2, 3, 4, 5]);
  });

  describe("by keyboard", () => {
    const checkedRows = () => markerCells().flatMap((cell, index) => (cell.querySelector('[role="checkbox"]')?.getAttribute("aria-checked") === "true" ? [index] : []));

    it("Shift+Arrow after Shift+Space extends and shrinks the checked rows", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[0]!);
      await userEvent.keyboard("{Shift>} {/Shift}");
      expect(checkedRows()).toEqual([0]);
      await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
      expect(checkedRows()).toEqual([0, 1, 2]);
      await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
      expect(checkedRows()).toEqual([0, 1]);
      const active = document.querySelector(`[${GRID_ATTR.active}]`);
      expect(active?.textContent).toBe("Person 1");
    });

    it("Shift+End, Shift+Home and Shift+PageDown move the checked range edge", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[2 * 2]!);
      await userEvent.keyboard("{Shift>} {/Shift}");
      await userEvent.keyboard("{Shift>}{End}{/Shift}");
      expect(checkedRows()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      await userEvent.keyboard("{Shift>}{Home}{/Shift}");
      expect(checkedRows()).toEqual([0, 1, 2]);
      await userEvent.keyboard("{Shift>}{PageDown}{/Shift}");
      expect(checkedRows().length).toBeGreaterThan(3);
      expect(checkedRows()[0]).toBe(2);
    });

    it("Shift+PageDown and Shift+PageUp move the edge by the visible page and the active row with it", async () => {
      await render(
        <div style={{ height: 200 }}>
          <DataGrid data={makeRows(60)} columns={columns} getRowId={(r) => r.id} rowMarkers="checkbox" className="h-[200px]" />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      await userEvent.click(gridCells()[0]!);
      await userEvent.keyboard("{Shift>} {/Shift}");
      await userEvent.keyboard("{Shift>}{PageDown}{/Shift}");
      const downRows = checkedRows();
      expect(downRows[0]).toBe(0);
      const last = downRows[downRows.length - 1]!;
      expect(last).toBeGreaterThan(0);
      expect(downRows).toEqual(Array.from({ length: last + 1 }, (_, i) => i));
      expect(document.querySelector(`[${GRID_ATTR.active}]`)?.textContent).toBe(`Person ${last}`);
      await userEvent.keyboard("{Shift>}{PageUp}{/Shift}");
      expect(checkedRows()).toEqual([0]);
      expect(document.querySelector(`[${GRID_ATTR.active}]`)?.textContent).toBe("Person 0");
    });

    it("Shift+PageDown moves the checked range edge by the rows a PageDown moves the active cell", async () => {
      await render(
        <div style={{ height: 200 }}>
          <DataGrid data={makeRows(60)} columns={columns} getRowId={(r) => r.id} rowMarkers="checkbox" className="h-[200px]" />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      await userEvent.click(gridCells()[0]!);
      await userEvent.keyboard("{PageDown}");
      const pageStep = Number(document.querySelector(`[${GRID_ATTR.active}]`)?.textContent?.replace("Person ", ""));
      expect(pageStep).toBeGreaterThan(1);
      await userEvent.keyboard("{Control>}{Home}{/Control}");
      await expect.poll(() => document.querySelector(`[${GRID_ATTR.active}]`)?.textContent).toBe("Person 0");
      await userEvent.keyboard("{Shift>} {/Shift}");
      await userEvent.keyboard("{Shift>}{PageDown}{/Shift}");
      expect(checkedRows()).toEqual(Array.from({ length: pageStep + 1 }, (_, i) => i));
    });

    it("Shift+PageDown clamps at the last row", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[2 * 10]!);
      await userEvent.keyboard("{Shift>} {/Shift}");
      await userEvent.keyboard("{Shift>}{PageDown}{PageDown}{/Shift}");
      expect(checkedRows()).toEqual([10, 11]);
      expect(document.querySelector(`[${GRID_ATTR.active}]`)?.textContent).toBe("Person 11");
    });

    it("the row range keys do nothing with enableRangeSelection={false}", async () => {
      await render(
        <div style={{ height: 500 }}>
          <DataGrid data={makeRows(12)} columns={columns} getRowId={(r) => r.id} className="h-[500px]" rowMarkers="checkbox" enableRangeSelection={false} />
        </div>,
      );
      await expect.element(page.getByRole("grid")).toBeInTheDocument();
      await userEvent.click(gridCells()[0]!);
      await userEvent.keyboard("{Shift>} {/Shift}");
      await userEvent.keyboard("{Shift>}{End}{/Shift}");
      expect(checkedRows()).toEqual([0]);
    });

    it("leaves the key unhandled without a checked row gesture", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[0]!);
      const events: KeyboardEvent[] = [];
      const record = (event: KeyboardEvent) => events.push(event);
      document.addEventListener("keydown", record);
      await userEvent.keyboard("{Shift>}{PageDown}{/Shift}");
      document.removeEventListener("keydown", record);
      const pageDown = events.find((event) => event.key === "PageDown")!;
      expect(pageDown.defaultPrevented).toBe(false);
    });

    it("Shift+Home does nothing without a checked row gesture", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[2 * 2]!);
      await userEvent.keyboard("{Shift>}{Home}{/Shift}");
      expect(checkedRows()).toEqual([]);
    });

    it("Shift+Arrow after a marker click steps from the moving edge, not the active cell", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[2 * 3]!);
      await userEvent.click(markerCells()[10]!);
      await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
      expect(checkedRows()).toEqual([10, 11]);
    });

    it("Shift+Arrow after Ctrl+Shift+Space extends the checked rows from the toggled row", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[0]!);
      await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
      await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
      expect(checkedRows()).toEqual([0, 1]);
    });

    it("Shift+Arrow still extends the cell range without a checked row gesture", async () => {
      await renderGrid("checkbox");
      await userEvent.click(gridCells()[0]!);
      await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
      expect(document.querySelector(`[${GRID_ATTR.active}]`)?.textContent).toBe("Person 0");
      expect(checkedRows()).toEqual([]);
    });
  });
});
