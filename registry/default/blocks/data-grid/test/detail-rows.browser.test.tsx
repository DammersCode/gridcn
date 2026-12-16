import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import type { ReactNode } from "react";
import { DataGrid, type DataGridApi, type DataGridProps } from "../data-grid";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { settle } from "./scroll-origin.test-helper";
import { DEFAULT_ALLOW, expectNoPaintMismatch, seeSameColor } from "./paint-parity.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const DETAIL = 120;
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const columns = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, header: `Col ${i}`, accessorKey: "name" as const, type: "text" as const, width: 150 }));

const renderDetail = ({ rowId, close }: { row: Row; rowId: string; viewRowIndex: number; close(): void }): ReactNode => (
  <div data-detail-content={rowId}>
    <span>Detail {rowId}</span>
    <input aria-label={`Note ${rowId}`} data-detail-input={rowId} />
    <button type="button" onClick={close}>
      Close {rowId}
    </button>
  </div>
);

type MountProps = Partial<Extract<DataGridProps<Row>, { store?: undefined }>> & { rowCount?: number };

async function mount({ rowCount = 20, ...props }: MountProps = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  const screen = await render(
    <div style={{ height: 400, width: 700 }}>
      <DataGrid ref={apiRef} data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={renderDetail} className="h-100" aria-label="Orders" {...props} />
    </div>,
  );
  await expect.poll(() => document.querySelector(GRID)).not.toBeNull();
  await settle();
  return { api: apiRef.current!, screen };
}

const GRID = '[role="grid"], [role="treegrid"]';
const root = () => document.querySelector<HTMLElement>(GRID)!;
const rowAt = (viewRow: number) => root().querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${viewRow}"]`)!;
const cellAt = (viewRow: number, columnId: string) => rowAt(viewRow).querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!;
const detailRow = (rowId: string) => document.querySelector(`[data-detail-content="${rowId}"]`)?.closest<HTMLElement>('[role="row"]') ?? null;
const toggleOf = (viewRow: number) => cellAt(viewRow, "c0").querySelector<HTMLButtonElement>("[data-grid-detail-toggle]")!;
/** The left edge of the text of a cell. */
const textLeft = (viewRow: number) => box(cellAt(viewRow, "c0").querySelector(":scope > span:last-child")!).left;
const box = (el: Element) => el.getBoundingClientRect();
const axeViolations = async () => (await axe.run(root(), { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length}`);

async function open(api: DataGridApi<Row>, ...rowIds: string[]) {
  for (const id of rowIds) api.actions.toggleDetail(id);
  await frame();
  await frame();
}

describe("detail rows: DOM and ARIA", () => {
  it("renders an open detail as a sibling row on the line of its data row, with one cell that spans every column", async () => {
    const { api } = await mount();
    await open(api, "row-1");
    const detail = detailRow("row-1")!;
    const data = rowAt(1);
    expect(detail.parentElement).toBe(data.parentElement);
    expect(detail.previousElementSibling).toBe(data);
    expect(detail.style.gridRowStart).toBe(data.style.gridRowStart);
    expect(detail.getAttribute("data-grid-detail")).toBe(root().getAttribute("data-grid-instance"));
    expect(detail.hasAttribute("data-grid-row-index")).toBe(false);
    const cells = [...detail.children];
    expect(cells).toHaveLength(1);
    expect(cells[0]!.getAttribute("role")).toBe("gridcell");
    expect(cells[0]!.getAttribute("aria-colindex")).toBe("1");
    expect(cells[0]!.getAttribute("aria-colspan")).toBe(String(columns.length));
    expect(cells[0]!.getAttribute("tabindex")).toBe("-1");
    expect(cells[0]!.getAttribute("aria-label")).toBe("Detail of Person 1");

    expect([rowAt(0), data, detail, rowAt(2)].map((el) => el.getAttribute("aria-rowindex"))).toEqual(["2", "3", "4", "5"]);
    expect(root().getAttribute("aria-rowcount")).toBe(String(20 + 1 + 1));

    expect(box(data).height).toBe(36);
    expect(box(detail).top).toBe(box(data).bottom);
    expect(box(detail).height).toBe(DETAIL);
    expect(box(rowAt(2)).top).toBe(box(detail).bottom);
    expect(box(cellAt(1, "c3")).height).toBe(36);

    const toggle = toggleOf(1);
    expect(toggle.hasAttribute("aria-expanded")).toBe(false);
    expect(toggle.getAttribute("aria-controls")).toBe(cells[0]!.id);
    expect(toggle.getAttribute("aria-label")).toBe("Collapse detail of Person 1");
    expect(cellAt(1, "c0").getAttribute("aria-expanded")).toBe("true");
    expect(cellAt(0, "c0").getAttribute("aria-expanded")).toBe("false");
    expect(toggleOf(0).getAttribute("aria-label")).toBe("Expand detail of Person 0");
    expect(toggleOf(0).hasAttribute("aria-controls")).toBe(false);
    expect(await axeViolations()).toEqual([]);
  });

  it("toggles by a click on the toggle, by toggleDetail, and closes through ctx.close", async () => {
    const onDetailExpandedChange = vi.fn();
    const { api } = await mount({ onDetailExpandedChange });
    await userEvent.click(toggleOf(2));
    await expect.poll(() => detailRow("row-2")).not.toBeNull();
    expect(onDetailExpandedChange).toHaveBeenLastCalledWith({ mode: "collapsed", ids: ["row-2"] });
    await userEvent.click(page.getByRole("button", { name: "Close row-2" }));
    await expect.poll(() => detailRow("row-2")).toBeNull();
    await open(api, "row-3");
    expect(detailRow("row-3")).not.toBeNull();
    await open(api, "row-3");
    expect(detailRow("row-3")).toBeNull();
    expect(box(rowAt(3)).height).toBe(36);
    expect(rowAt(3).style.height).toBe("");
    expect(rowAt(4).getAttribute("aria-rowindex")).toBe("6");
  });

  it("hides the toggle of a row whose hasDetail is false and keeps its text aligned", async () => {
    const { api } = await mount({ hasDetail: (row) => row.id !== "row-1" });
    expect(toggleOf(1)).toBeNull();
    expect(cellAt(1, "c0").hasAttribute("aria-expanded")).toBe(false);
    expect(textLeft(1)).toBe(textLeft(2));
    await open(api, "row-1");
    expect(detailRow("row-1")).toBeNull();
    expect(toggleOf(2)).not.toBeNull();
  });

  it("follows hasDetail when a row edit flips it", async () => {
    const { api } = await mount({ data: undefined, defaultData: makeRows(20), hasDetail: (row) => row.name !== "blocked" });
    expect(toggleOf(1)).not.toBeNull();
    api.actions.commitCellValue({ rowId: "row-1", columnId: "c1" }, "blocked");
    await expect.poll(() => toggleOf(1)).toBeNull();
    expect(toggleOf(2)).not.toBeNull();
  });

  it("spans the detail cell over the data columns only with row markers on", async () => {
    const { api } = await mount({ rowMarkers: "number" });
    await open(api, "row-1");
    const cell = detailRow("row-1")!.querySelector('[role="gridcell"]')!;
    expect(cell.getAttribute("aria-colspan")).toBe(String(columns.length));
    expect(root().getAttribute("aria-colcount")).toBe(String(columns.length));
    expect(await axeViolations()).toEqual([]);
  });

  it("shows the toggle in detailToggleColumn", async () => {
    await mount({ detailToggleColumn: "c2" });
    expect(cellAt(0, "c0").querySelector("[data-grid-detail-toggle]")).toBeNull();
    expect(cellAt(0, "c2").querySelector("[data-grid-detail-toggle]")).not.toBeNull();
    expect(cellAt(0, "c2").getAttribute("aria-expanded")).toBe("false");
  });

  it("renders no toggle, no detail row and no detail height without renderDetail", async () => {
    await mount({ detail: detailRows, renderDetail: undefined, defaultDetailExpanded: { mode: "collapsed", ids: ["row-1"] } });
    expect(root().querySelector("[data-grid-detail-toggle]")).toBeNull();
    expect(root().querySelector("[data-grid-detail]")).toBeNull();
    expect(root().getAttribute("aria-rowcount")).toBe("21");
    expect(rowAt(2).getAttribute("aria-rowindex")).toBe("4");
    expect(box(rowAt(1)).height).toBe(36);
    expect(box(rowAt(2)).top).toBe(box(rowAt(1)).bottom);
  });
});

describe("detail rows: pointer, hover, and editing", () => {
  it("tints only the data part on hover, tints no row over the detail, and a click in the detail keeps the active cell", async () => {
    const { api } = await mount();
    await open(api, "row-1");
    await userEvent.click(cellAt(0, "c1"));
    expect(api.store.getState().activeCell).toEqual({ row: 0, col: 1 });
    await userEvent.hover(cellAt(1, "c2"));
    await expect.poll(() => rowAt(1).hasAttribute("data-hovered")).toBe(true);
    expect(box(rowAt(1)).height).toBe(36);
    const panel = detailRow("row-1")!.querySelector<HTMLElement>("[data-grid-detail-panel]")!;
    await userEvent.hover(panel, { position: { x: 300, y: 60 } });
    await expect.poll(() => root().querySelectorAll("[data-hovered]").length).toBe(0);
    await userEvent.click(panel, { position: { x: 300, y: 60 } });
    expect(api.store.getState().activeCell).toEqual({ row: 0, col: 1 });
    await userEvent.click(page.getByRole("textbox", { name: "Note row-1" }));
    await userEvent.keyboard("abc{Delete}{ArrowDown}");
    expect(api.store.getState().activeCell).toEqual({ row: 0, col: 1 });
    expect(document.querySelector<HTMLInputElement>('[data-detail-input="row-1"]')!.value).toBe("abc");
  });

  it("announces a detail row that a click on its toggle opens or closes", async () => {
    await mount();
    const live = () => document.querySelector("[data-grid-live-region]")?.textContent;
    await userEvent.click(toggleOf(1));
    await expect.poll(live).toBe("Detail of Person 1 opened");
    await userEvent.click(toggleOf(1));
    await expect.poll(live).toBe("Detail of Person 1 closed");
  });

  it("opens the editor of an open row inside its data part, and the detail stays", async () => {
    const { api } = await mount();
    await open(api, "row-1");
    await userEvent.click(cellAt(1, "c1"));
    await userEvent.keyboard("x");
    const editor = await vi.waitFor(() => cellAt(1, "c1").querySelector<HTMLElement>("input, textarea")!);
    expect(box(editor).bottom).toBeLessThanOrEqual(box(rowAt(1)).bottom);
    expect(box(editor).top).toBeGreaterThanOrEqual(box(rowAt(1)).top);
    expect(detailRow("row-1")).not.toBeNull();
    await open(api, "row-1");
    expect(api.store.getState().editing?.rowId).toBe("row-1");
  });

  it("keeps focus, the clamped line and the data height of a parked active row with an open detail", async () => {
    const { api } = await mount({ rowCount: 2000 });
    await open(api, "row-3");
    await userEvent.click(cellAt(3, "c1"));
    const grid = root();
    for (let top = 1500; top <= 15_000; top += 1500) {
      grid.scrollTop = top;
      await frame();
      await frame();
    }
    await settle();
    const parked = rowAt(3);
    expect(document.activeElement).toBe(cellAt(3, "c1"));
    expect(parked.style.gridRowStart).toBe("1");
    expect(detailRow("row-3")!.style.gridRowStart).toBe(parked.style.gridRowStart);
    expect(box(parked).height).toBe(36);
    expect(box(detailRow("row-3")!).height).toBe(DETAIL);
  });
});

describe("detail rows: focus and paint", () => {
  it("shows the active ring on a detail cell that the keyboard focused, and none before", async () => {
    const { api } = await mount();
    await open(api, "row-1");
    const panelOf = () => detailRow("row-1")?.querySelector<HTMLElement>('[role="gridcell"] [data-grid-detail-panel]') ?? null;
    expect(getComputedStyle(panelOf()!).outlineStyle).toBe("none");
    // Mod+Enter closes the open detail row, then opens it again and moves the focus into it, as a keyboard user does
    await userEvent.click(cellAt(1, "c1"));
    await userEvent.keyboard("{Control>}{Enter}{/Control}{Control>}{Enter}{/Control}");
    await expect.poll(() => document.activeElement === panelOf()?.closest('[role="gridcell"]')).toBe(true);
    const panel = panelOf()!;
    const cell = panel.closest<HTMLElement>('[role="gridcell"]')!;
    expect(cell.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(panel).outlineStyle).toBe("solid");
    expect(getComputedStyle(panel).outlineWidth).toBe("2px");
    // The scroll-fade mask sits inside the ring box, so the ring stays whole at a faded edge.
    const masks: string[] = [];
    for (let el: HTMLElement | null = panel; el && el !== document.body; el = el.parentElement) masks.push(getComputedStyle(el).maskImage);
    expect(masks.every((mask) => mask === "none")).toBe(true);
    // Firefox has no scroll-driven animations, so the panel draws no fade there
    if (CSS.supports("animation-timeline: scroll()")) expect([...panel.querySelectorAll("*")].some((el) => getComputedStyle(el).maskImage !== "none")).toBe(true);
  });

  it("paints the toggle cells and the detail row like the row and selection layers, open and closed, light and dark", async () => {
    // in the 414px default viewport the 700px grid runs off screen, and the hover and click steps scroll the page
    await page.viewport(1280, 800);
    try {
      // six rows fit the 400px grid with the detail open, so no rendered row lies outside the scroller
      const { api } = await mount({ rowMarkers: "checkbox", rowCount: 6 });
      const options = { allow: `${DEFAULT_ALLOW}, [data-grid-marker-cell][data-row-selected]` };
      // row 1 is checked and hovered, row 2 only in the range; sampled beside the checkbox, the marker shows its own tint
      const expectMarkerTints = (theme: string) => {
        for (const [row, columnId] of [[1, "c1"], [2, "c0"]] as const) {
          const marker = rowAt(row).querySelector("[data-grid-marker-cell]")!;
          expect(marker.hasAttribute("data-row-selected"), `${theme} row ${row}`).toBe(true);
          const { left, top, height } = box(marker);
          expect(seeSameColor({ x: left + 4, y: top + height / 2 }, cellAt(row, columnId)), `${theme} row ${row}`).toBe(true);
        }
      };
      await expectNoPaintMismatch(root(), [
        { name: "closed", apply: () => {} },
        { name: "open", apply: () => open(api, "row-1") },
        { name: "hovered open row", apply: () => userEvent.hover(cellAt(1, "c2")) },
        { name: "active toggle cell", apply: () => userEvent.click(cellAt(1, "c0")) },
        { name: "range over the open row", apply: () => userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}") },
        { name: "checked open row", apply: () => api.actions.setRowChecked("row-1", true) },
      ], options);
      expectMarkerTints("light");
      await expectNoPaintMismatch(root(), [
        { name: "dark", apply: () => document.documentElement.classList.add("dark") },
        { name: "closed dark", apply: () => open(api, "row-1") },
      ], options);
      expectMarkerTints("dark");
    } finally {
      document.documentElement.classList.remove("dark");
      await page.viewport(414, 896);
    }
  });
});

describe("detail rows: heights and views", () => {
  it("places detail rows with getRowHeight, each data row at its own height", async () => {
    const { api } = await mount({ getRowHeight: (_row, i) => (i % 2 ? 50 : 30) });
    await open(api, "row-1", "row-4");
    const geometry = api.store.getState().rowGeometry;
    const top0 = box(rowAt(0)).top;
    for (const i of [0, 1, 2, 3, 4, 5]) {
      expect(box(rowAt(i)).top - top0, `row ${i}`).toBe(geometry.offsetOf(i));
      expect(box(rowAt(i)).height, `row ${i}`).toBe(i % 2 ? 50 : 30);
    }
    expect(box(detailRow("row-1")!).top).toBe(box(rowAt(1)).bottom);
    expect(box(detailRow("row-4")!).bottom).toBe(box(rowAt(5)).top);
  });

  it("gives group rows no toggle and no detail, and their data rows both", async () => {
    const groupColumns = [{ id: "active", header: "Active", accessorKey: "active" as const, type: "checkbox" as const, width: 120 }, ...columns];
    const { api } = await mount({ columns: groupColumns, defaultGroupBy: ["active"], defaultExpanded: { mode: "expanded", ids: [] }, detailToggleColumn: "c0" });
    const groupRows = [...root().querySelectorAll<HTMLElement>("[data-grid-group-row]")];
    expect(groupRows.length).toBeGreaterThan(0);
    for (const row of groupRows) expect(row.querySelector("[data-grid-detail-toggle]")).toBeNull();
    const firstData = root().querySelector<HTMLElement>('[role="row"][data-grid-row-index]:not([data-grid-group-row])')!;
    const toggle = firstData.querySelector<HTMLButtonElement>("[data-grid-detail-toggle]")!;
    await userEvent.click(toggle);
    await expect.poll(() => root().querySelectorAll("[data-grid-detail]").length).toBe(1);
    const viewRow = Number(firstData.dataset["gridRowIndex"]);
    expect(api.store.getState().rowGeometry.detailOf(viewRow)).toBe(DETAIL);
    expect(await axeViolations()).toEqual([]);
  });

  it("opens the detail of a tree row in a treegrid", async () => {
    const rows = makeRows(12).map((row, i) => ({ ...row, parent: i < 3 ? null : `row-${i % 3}` }));
    const { api } = await mount({ data: rows, tree: treeData, getParentId: (row) => (row as Row & { parent: string | null }).parent, defaultExpanded: { mode: "expanded", ids: [] } });
    await open(api, "row-0");
    const detail = detailRow("row-0")!;
    expect(detail.previousElementSibling).toBe(rowAt(0));
    expect(rowAt(0).getAttribute("aria-level")).toBe("1");
    expect(cellAt(0, "c0").querySelector("[data-grid-tree-toggle]")).not.toBeNull();
    expect(cellAt(0, "c0").querySelector("[data-grid-detail-toggle]")).not.toBeNull();
    expect(detail.getAttribute("aria-rowindex")).toBe("3");
    expect(detail.getAttribute("aria-level")).toBe("2");
    expect(rowAt(1).getAttribute("aria-rowindex")).toBe("4");
    expect(await axeViolations()).toEqual([]);
  });
});

describe("detail rows: the render context", () => {
  it("passes the data row index, which a sort does not change", async () => {
    const seen: Record<string, number> = {};
    const record = (props: { row: Row; rowId: string; viewRowIndex: number; dataRowIndex: number; close(): void }): ReactNode => {
      seen[props.rowId] = props.dataRowIndex;
      return renderDetail(props);
    };
    const { api } = await mount({ detail: detailRows, renderDetail: record, defaultSortState: [{ columnId: "c0", direction: "desc" }] });
    await open(api, "row-17");
    expect(seen["row-17"]).toBe(17);
  });
});

describe("detail rows: a renderDetail that throws", () => {
  it("shows the error label in that detail row only, keeps the grid mounted, and reports the first throw of the grid", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("detail boom");
    const throwing = (props: { row: Row; rowId: string; viewRowIndex: number; close(): void }): ReactNode => {
      if (props.rowId === "row-1" || props.rowId === "row-3") throw boom;
      return renderDetail(props);
    };
    try {
      const { api } = await mount({ detail: detailRows, renderDetail: throwing });
      await open(api, "row-1", "row-2", "row-3");
      expect(root().isConnected).toBe(true);
      expect(document.querySelector('[role="gridcell"][aria-label="Detail of Person 1"]')?.textContent).toBe("Could not show this detail.");
      expect(detailRow("row-2")).not.toBeNull();
      expect(reportError.mock.calls).toEqual([[boom]]);
    } finally {
      error.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
