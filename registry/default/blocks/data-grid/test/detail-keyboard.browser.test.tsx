import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DataGridSearch } from "@/registry/default/blocks/data-grid-toolbar/search";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type DataGridApi, type DataGridProps } from "../data-grid";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { settle } from "./scroll-origin.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const DETAIL = 240;
const CHORD = "{Control>}{Enter}{/Control}";
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const columns = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, header: `Col ${i}`, accessorKey: "name" as const, type: "text" as const, width: 150 }));
const nestedColumns = [{ id: "n0", header: "Line", accessorKey: "name" as const, type: "text" as const, width: 150 }];

type Ctx = { row: Row; rowId: string; viewRowIndex: number; close(): void };

const formDetail = ({ rowId }: Ctx): ReactNode => (
  <div data-detail-content={rowId}>
    <input aria-label={`Note ${rowId}`} />
    <Popover>
      <PopoverTrigger>Options {rowId}</PopoverTrigger>
      <PopoverContent>
        <input aria-label={`Popup note ${rowId}`} />
      </PopoverContent>
    </Popover>
  </div>
);

/** A nested gridcn in the detail; with `withDetail` the nested rows open their own details. */
const nestedDetail =
  (withDetail: boolean) =>
  ({ rowId }: Ctx): ReactNode => (
    <div data-detail-content={rowId} style={{ height: 200 }}>
      <DataGrid
        data={makeRows(3)}
        columns={nestedColumns}
        getRowId={(r) => `${rowId}-${r.id}`}
        aria-label={`Lines of ${rowId}`}
        className="h-50"
        detailHeight={60}
        detail={detailRows} renderDetail={withDetail ? ({ rowId: inner }) => <input aria-label={`Inner ${inner}`} /> : undefined}
      />
    </div>
  );

type MountProps = Partial<Extract<DataGridProps<Row>, { store?: undefined }>> & { rowCount?: number };

async function mount({ rowCount = 20, ...props }: MountProps = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ height: 500, width: 700 }}>
      <DataGrid ref={apiRef} data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={formDetail} className="h-125" aria-label="Orders" {...props} />
    </div>,
  );
  await expect.poll(() => document.querySelector(GRID)).not.toBeNull();
  await settle();
  return apiRef.current!;
}

const GRID = '[role="grid"], [role="treegrid"]';
const root = () => document.querySelector<HTMLElement>(GRID)!;
const rowAt = (viewRow: number, grid = root()) => grid.querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${viewRow}"]`)!;
const cellAt = (viewRow: number, columnId: string, grid = root()) => rowAt(viewRow, grid).querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!;
const detailRow = (rowId: string) => document.querySelector(`[data-detail-content="${rowId}"]`)?.closest<HTMLElement>('[role="row"]') ?? null;
const detailCell = (rowId: string) => detailRow(rowId)?.querySelector<HTMLElement>(':scope > [role="gridcell"]') ?? null;
const nestedGrid = (rowId: string) => page.getByRole("grid", { name: `Lines of ${rowId}` }).element() as HTMLElement;
const box = (el: Element) => el.getBoundingClientRect();
const axeViolations = async () => (await axe.run(root(), { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length}`);

async function openByKeyboard(viewRow: number) {
  await userEvent.click(cellAt(viewRow, "c1"));
  await userEvent.keyboard(CHORD);
  await expect.poll(() => detailCell(`row-${viewRow}`)).not.toBeNull();
}

describe("detail rows: keyboard toggle and focus hand-off", () => {
  it("opens the active row's detail on Mod+Enter and moves focus to the detail cell, with the names unchanged", async () => {
    const api = await mount();
    await openByKeyboard(2);
    await expect.poll(() => document.activeElement).toBe(detailCell("row-2"));
    expect(detailCell("row-2")!.getAttribute("aria-label")).toBe("Detail of Person 2");
    expect(cellAt(2, "c0").querySelector("[data-grid-detail-toggle]")!.getAttribute("aria-label")).toBe("Collapse detail of Person 2");
    expect(api.store.getState().activeCell).toEqual({ row: 2, col: 1 });
    expect(await axeViolations()).toEqual([]);
  });

  it("scrolls a text-only detail taller than its height from the keyboard", async () => {
    const notes = ({ rowId }: Ctx): ReactNode => <p data-detail-content={rowId}>{"A long note about the order. ".repeat(80)}</p>;
    await mount({ renderDetail: notes });
    await openByKeyboard(2);
    expect(await axeViolations()).toEqual([]);
    const scroller = detailCell("row-2")!.querySelector<HTMLElement>("[data-grid-detail-panel] > div")!;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(scroller);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => scroller.scrollTop).toBeGreaterThan(0);
  });

  it("opens the detail on Enter in a toggle cell that cannot be edited, and edits in one that can", async () => {
    const readOnlyColumns = columns.map((column, i) => (i === 0 ? { ...column, readOnly: true } : column));
    const api = await mount({ columns: readOnlyColumns });
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    await expect.poll(() => detailRow("row-2")).not.toBeNull();
    expect(api.store.getState().editing).toBeNull();
    expect(await axeViolations()).toEqual([]);
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-2")).toBeNull();
  });

  it("opens the detail on Enter in a read-only toggle cell that holds a control, and leaves the focus off the control", async () => {
    const readOnlyColumns = columns.map((column, i) => (i === 0 ? { ...column, readOnly: true, renderCell: () => <button type="button" tabIndex={-1}>Go</button> } : column));
    await mount({ columns: readOnlyColumns });
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    await expect.poll(() => detailRow("row-2")).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(detailCell("row-2"));
  });

  it("opens no detail on Enter in a read-only toggle cell when the keymap clears toggleDetail", async () => {
    const readOnlyColumns = columns.map((column, i) => (i === 0 ? { ...column, readOnly: true } : column));
    const api = await mount({ columns: readOnlyColumns, keymap: { toggleDetail: [] } });
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    await frame();
    await frame();
    expect(detailRow("row-2")).toBeNull();
    expect(api.store.getState().editing).toBeNull();
  });

  it("opens the detail on Enter in a read-only checkbox toggle cell", async () => {
    const checkboxColumns = columns.map((column, i) => (i === 0 ? { id: "c0", header: "Active", accessorKey: "active" as const, type: "checkbox" as const, readOnly: true, width: 150 } : column));
    const api = await mount({ columns: checkboxColumns });
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    await expect.poll(() => detailRow("row-2")).not.toBeNull();
    expect((api.store.getState().data as Row[])[2]!.active).toBe(makeRows(20)[2]!.active);
  });

  it("keeps Enter for editing in an editable toggle cell", async () => {
    const api = await mount();
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    await expect.poll(() => api.store.getState().editing).not.toBeNull();
    expect(detailRow("row-2")).toBeNull();
  });

  it("toggles once on Enter and once on Space on a focused toggle button, with no edit and no selection change", async () => {
    const onDataChange = vi.fn();
    const api = await mount({ onDataChange });
    await userEvent.click(cellAt(2, "c1"));
    const before = api.store.getState();
    const toggle = cellAt(2, "c0").querySelector<HTMLElement>("[data-grid-detail-toggle]")!;
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => detailRow("row-2")).not.toBeNull();
    expect(document.activeElement).toBe(toggle);
    await userEvent.keyboard(" ");
    await expect.poll(() => detailRow("row-2")).toBeNull();
    const after = api.store.getState();
    expect(after.editing).toBeNull();
    expect(after.activeCell).toEqual(before.activeCell);
    expect(after.selection).toEqual(before.selection);
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("toggles once on Mod+Enter on a focused toggle button of the active row", async () => {
    const onDetailExpandedChange = vi.fn();
    await mount({ onDetailExpandedChange });
    await userEvent.click(cellAt(2, "c1"));
    cellAt(2, "c0").querySelector<HTMLElement>("[data-grid-detail-toggle]")!.focus();
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-2")).not.toBeNull();
    await frame();
    expect(onDetailExpandedChange).toHaveBeenCalledOnce();
  });

  it("opens the link of a link cell on Alt+Enter in a row with a detail, and Mod+Enter there toggles the detail", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const linkColumns = [...columns, { id: "site", header: "Site", accessorFn: (r: Row) => `https://example.com/${r.id}`, type: "url" as const, width: 150 }];
    await mount({ columns: linkColumns, defaultDetailExpanded: { mode: "collapsed", ids: ["row-2"] } });
    await userEvent.click(cellAt(2, "site"));
    await userEvent.keyboard("{Alt>}{Enter}{/Alt}");
    expect(open).toHaveBeenCalledWith("https://example.com/row-2", "_blank", "noopener,noreferrer");
    expect(detailRow("row-2")).not.toBeNull();
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-2")).toBeNull();
    expect(open).toHaveBeenCalledOnce();
    open.mockRestore();
  });

  it("returns focus to the active cell on Escape from a text input, and the detail stays open", async () => {
    const api = await mount();
    await openByKeyboard(2);
    await userEvent.click(page.getByRole("textbox", { name: "Note row-2" }));
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.activeElement).toBe(cellAt(2, "c1"));
    expect(detailRow("row-2")).not.toBeNull();
    expect(api.store.getState().selection.current).not.toBeNull();
  });

  it("closes the detail on the chord from a text input and returns focus to the row", async () => {
    await mount();
    await openByKeyboard(3);
    await userEvent.click(page.getByRole("textbox", { name: "Note row-3" }));
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-3")).toBeNull();
    expect(document.activeElement).toBe(cellAt(3, "c1"));
  });

  it("moves the active cell to the detail's own row when focus returns from another row's detail", async () => {
    const api = await mount();
    api.actions.toggleDetail("row-5");
    await frame();
    await userEvent.click(cellAt(1, "c2"));
    await userEvent.click(page.getByRole("textbox", { name: "Note row-5" }));
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.activeElement).toBe(cellAt(5, "c2"));
    expect(api.store.getState().activeCell).toEqual({ row: 5, col: 2 });
  });

  it("closes the popover inside the detail on Escape and keeps focus in the detail", async () => {
    await mount();
    await openByKeyboard(1);
    await userEvent.click(page.getByRole("button", { name: "Options row-1" }));
    const popupInput = page.getByRole("textbox", { name: "Popup note row-1" });
    await expect.element(popupInput).toBeVisible();
    await userEvent.click(popupInput);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[aria-label="Popup note row-1"]')).toBeNull();
    expect(detailRow("row-1")!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(cellAt(1, "c1"));
  });

  it("leaves Mod+Enter to a textarea in the detail that handles it, and toggles on it from a textarea that does not", async () => {
    const onSubmit = vi.fn();
    const withTextareas = ({ rowId }: Ctx): ReactNode => (
      <div data-detail-content={rowId}>
        <textarea
          aria-label={`Reply ${rowId}`}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.ctrlKey) {
              event.preventDefault();
              onSubmit();
            }
          }}
        />
        <textarea aria-label={`Plain ${rowId}`} />
      </div>
    );
    await mount({ detail: detailRows, renderDetail: withTextareas });
    await openByKeyboard(2);
    await userEvent.click(page.getByRole("textbox", { name: "Reply row-2" }));
    await userEvent.keyboard(CHORD);
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(detailRow("row-2")).not.toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Reply row-2");
    await userEvent.click(page.getByRole("textbox", { name: "Plain row-2" }));
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-2")).toBeNull();
    expect(document.activeElement).toBe(cellAt(2, "c1"));
  });

  it("leaves Escape and the chord in a popup that the detail content portals out", async () => {
    const portaled = ({ rowId }: Ctx): ReactNode => <div data-detail-content={rowId}>{createPortal(<input aria-label={`Portaled ${rowId}`} />, document.body)}</div>;
    await mount({ detail: detailRows, renderDetail: portaled });
    await openByKeyboard(1);
    await userEvent.click(page.getByRole("textbox", { name: "Portaled row-1" }));
    await userEvent.keyboard(`{Escape}${CHORD}`);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Portaled row-1");
    expect(detailRow("row-1")).not.toBeNull();
  });

  it("keeps printable keys, Enter, Space, arrows, and Delete in the detail input", async () => {
    const onDataChange = vi.fn();
    const api = await mount({ onDataChange });
    await openByKeyboard(2);
    await userEvent.click(page.getByRole("textbox", { name: "Note row-2" }));
    // ArrowUp and ArrowDown move the caret to the start and the end of a single-line input
    await userEvent.keyboard("ab {Enter}{ArrowUp}{ArrowDown}{ArrowLeft}{Delete}c");
    expect(api.store.getState().activeCell).toEqual({ row: 2, col: 1 });
    expect(api.store.getState().editing).toBeNull();
    expect(onDataChange).not.toHaveBeenCalled();
    expect((page.getByRole("textbox", { name: "Note row-2" }).element() as HTMLInputElement).value).toBe("abc");
  });

  it("keeps Mod+F in the detail away from the host search", async () => {
    await render(
      <div style={{ height: 500, width: 700 }}>
        <DataGridProvider data={makeRows(10)} columns={columns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={formDetail} defaultDetailExpanded={{ mode: "collapsed", ids: ["row-1"] }}>
          <DataGridSearch />
          <DataGridRoot className="h-100" aria-label="Orders">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>,
    );
    await expect.poll(() => detailRow("row-1")).not.toBeNull();
    await userEvent.click(page.getByRole("textbox", { name: "Note row-1" }));
    await userEvent.keyboard("{Control>}f{/Control}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-1");
    await userEvent.click(cellAt(0, "c1"));
    await userEvent.keyboard("{Control>}f{/Control}");
    await expect.poll(() => document.activeElement?.closest("[data-grid-search]")).not.toBeNull();
  });
});

describe("detail rows: focus retention and focus steal", () => {
  it("keeps focus in the detail when the host edit commits on the move into it", async () => {
    const api = await mount();
    api.actions.toggleDetail("row-2");
    await frame();
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("x");
    await expect.poll(() => api.store.getState().editing).not.toBeNull();
    await userEvent.click(page.getByRole("textbox", { name: "Note row-2" }));
    await expect.poll(() => api.store.getState().editing).toBeNull();
    await frame();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-2");
  });

  it("keeps focus in the detail when the host active cell moves by the API", async () => {
    const api = await mount();
    await openByKeyboard(2);
    await userEvent.click(page.getByRole("textbox", { name: "Note row-2" }));
    api.actions.selectCellAt({ row: 4, col: 2 });
    await frame();
    await frame();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-2");
  });

  it("keeps a focused detail mounted while its row scrolls out both ways, parks it off screen, and releases it when focus leaves", async () => {
    const api = await mount({ rowCount: 2000 });
    api.actions.toggleDetail("row-40");
    await userEvent.click(cellAt(0, "c1"));
    const grid = root();
    grid.scrollTop = 40 * 36 - 100;
    await settle();
    await userEvent.click(page.getByRole("textbox", { name: "Note row-40" }));
    for (const top of [8000, 20_000, 40_000]) {
      grid.scrollTop = top;
      await frame();
      await frame();
    }
    await settle();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-40");
    expect(box(detailRow("row-40")!).bottom).toBeLessThanOrEqual(box(grid).top);
    grid.scrollTop = 0;
    await settle();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-40");
    expect(box(detailRow("row-40")!).top).toBeGreaterThanOrEqual(box(grid).bottom);
    await userEvent.click(cellAt(1, "c1"));
    await settle();
    expect(detailRow("row-40")).toBeNull();
  });

  it("keeps a parked detail and its typed text through a window blur that leaves the input active", async () => {
    const api = await mount({ rowCount: 2000 });
    api.actions.toggleDetail("row-40");
    await userEvent.click(cellAt(0, "c1"));
    const grid = root();
    grid.scrollTop = 40 * 36 - 100;
    await settle();
    await userEvent.click(page.getByRole("textbox", { name: "Note row-40" }));
    await userEvent.keyboard("draft");
    grid.scrollTop = 0;
    await settle();
    const input = page.getByRole("textbox", { name: "Note row-40" }).element() as HTMLInputElement;
    input.dispatchEvent(new FocusEvent("blur", { relatedTarget: null }));
    input.dispatchEvent(new FocusEvent("focusout", { relatedTarget: null, bubbles: true }));
    window.dispatchEvent(new Event("blur"));
    await settle();
    expect(detailRow("row-40")).not.toBeNull();
    expect((page.getByRole("textbox", { name: "Note row-40" }).element() as HTMLInputElement).value).toBe("draft");
  });

  it("releases a focused detail that its content closes, so reopening it off-window pins nothing", async () => {
    const withClose = ({ rowId, close }: Ctx): ReactNode => (
      <div data-detail-content={rowId}>
        <button type="button" onClick={close}>
          Close {rowId}
        </button>
      </div>
    );
    const api = await mount({ rowCount: 2000, detail: detailRows, renderDetail: withClose });
    api.actions.toggleDetail("row-40");
    await userEvent.click(cellAt(0, "c1"));
    const grid = root();
    grid.scrollTop = 40 * 36 - 100;
    await settle();
    await userEvent.click(page.getByRole("button", { name: "Close row-40" }));
    await expect.poll(() => detailRow("row-40")).toBeNull();
    expect(document.activeElement).toBe(cellAt(40, "c1"));
    // The active row stays rendered off-window, so the cursor leaves it first.
    await userEvent.click(cellAt(38, "c1"));
    grid.scrollTop = 0;
    await settle();
    api.actions.toggleDetail("row-40");
    await settle();
    expect(detailRow("row-40")).toBeNull();
    expect(rowAt(40)).toBeNull();
  });
});

describe("detail rows: commands, edits, trees, and content that keeps its keys", () => {
  it("runs a commands entry that shadows toggleDetail from inside the detail, like on a cell", async () => {
    const run = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = await mount({ commands: { toggleDetail: { run } } });
    api.actions.toggleDetail("row-2");
    await frame();
    await userEvent.click(page.getByRole("textbox", { name: "Note row-2" }));
    await userEvent.keyboard(CHORD);
    expect(run).toHaveBeenCalledOnce();
    expect(detailRow("row-2")).not.toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-2");
    await userEvent.click(cellAt(3, "c1"));
    await userEvent.keyboard(CHORD);
    expect(run).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("leaves Escape and Mod+Enter to the content while a host edit waits on its commit", async () => {
    const pending = { "~standard": { version: 1, vendor: "mock", validate: () => new Promise(() => {}) } };
    const pendingColumns = columns.map((column) => (column.id === "c1" ? { ...column, validate: pending } : column));
    const api = await mount({ columns: pendingColumns as never });
    api.actions.toggleDetail("row-2");
    await frame();
    await userEvent.click(cellAt(2, "c1"));
    await userEvent.keyboard("x");
    await expect.poll(() => api.store.getState().editing).not.toBeNull();
    await userEvent.click(page.getByRole("textbox", { name: "Note row-2" }));
    await frame();
    expect(api.store.getState().editing).not.toBeNull();
    await userEvent.keyboard(`{Escape}${CHORD}`);
    expect(api.store.getState().editing).not.toBeNull();
    expect(detailRow("row-2")).not.toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note row-2");
  });

  it("opens and closes the detail of a tree row by keyboard", async () => {
    const tree = makeRows(6).map((row, i) => ({ ...row, parent: i < 2 ? null : "row-0" }));
    const api = await mount({ data: tree, tree: treeData, getParentId: (row: Row & { parent: string | null }) => row.parent } as never);
    await expect.poll(() => document.querySelector('[role="treegrid"]')).not.toBeNull();
    await openByKeyboard(0);
    await expect.poll(() => document.activeElement).toBe(detailCell("row-0"));
    expect(detailRow("row-0")!.getAttribute("aria-level")).toBe("2");
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-0")).toBeNull();
    expect(document.activeElement).toBe(cellAt(0, "c1"));
    expect(api.store.getState().detailExpanded).toEqual({ mode: "collapsed", ids: [] });
  });

  it("scrolls a detail opened by keyboard on the last visible row into view", async () => {
    await mount();
    const last = 11;
    expect(box(rowAt(last)).bottom).toBeLessThanOrEqual(box(root()).bottom);
    await openByKeyboard(last);
    await settle();
    expect(box(detailRow(`row-${last}`)!).bottom).toBeLessThanOrEqual(box(root()).bottom + 1);
    expect(document.activeElement).toBe(detailCell(`row-${last}`));
  });

  it("scrolls a detail opened by keyboard on the last row of the grid into view", async () => {
    await mount();
    root().scrollTop = root().scrollHeight;
    await settle();
    await openByKeyboard(19);
    await settle();
    expect(box(detailRow("row-19")!).bottom).toBeLessThanOrEqual(box(root()).bottom + 1);
  });

  it("shows the top of a keyboard-opened detail taller than the viewport", async () => {
    await mount({ detailHeight: 900 });
    // row 12 is cut by the viewport bottom
    await openByKeyboard(12);
    await settle();
    const detailTop = box(detailRow("row-12")!).top;
    expect(detailTop).toBeGreaterThanOrEqual(box(root()).top);
    expect(detailTop).toBeLessThan(box(root()).bottom);
  });

  it("does not scroll when a press on the toggle opens a detail", async () => {
    await mount();
    root().scrollTop = 0;
    await userEvent.click(cellAt(11, "c0").querySelector<HTMLElement>("[data-grid-detail-toggle]")!);
    await expect.poll(() => detailRow("row-11")).not.toBeNull();
    await settle();
    expect(root().scrollTop).toBe(0);
  });

  it("keeps the detail state in aria-expanded on a tree leaf that shares the toggle column", async () => {
    const tree = makeRows(6).map((row, i) => ({ ...row, parent: i < 2 ? null : "row-0" }));
    await mount({ data: tree, tree: treeData, getParentId: (row: Row & { parent: string | null }) => row.parent, defaultExpanded: { mode: "expanded", ids: [] } } as never);
    await expect.poll(() => document.querySelector('[role="treegrid"]')).not.toBeNull();
    // view row 1 is row-2, the first child of row-0
    const leafExpanded = () => cellAt(1, "c0").getAttribute("aria-expanded");
    await expect.poll(leafExpanded).toBe("false");
    await userEvent.click(cellAt(1, "c1"));
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailCell("row-2")).not.toBeNull();
    expect(leafExpanded()).toBe("true");
    expect(await axeViolations()).toEqual([]);
  });

  it("toggles only its own state on Enter and Space on a focused tree toggle or detail toggle of the same tree row", async () => {
    const tree = makeRows(6).map((row, i) => ({ ...row, parent: i < 2 ? null : "row-0" }));
    const api = await mount({ data: tree, tree: treeData, getParentId: (row: Row & { parent: string | null }) => row.parent } as never);
    await expect.poll(() => document.querySelector('[role="treegrid"]')).not.toBeNull();
    const toggleIn = (selector: string) => cellAt(0, "c0").querySelector<HTMLElement>(selector)!;
    const treeOpen = () => cellAt(0, "c0").getAttribute("aria-expanded");
    toggleIn("[data-grid-tree-toggle]").focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(treeOpen).toBe("true");
    await userEvent.keyboard(" ");
    await expect.poll(treeOpen).toBe("false");
    expect(detailRow("row-0")).toBeNull();
    toggleIn("[data-grid-detail-toggle]").focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => detailRow("row-0")).not.toBeNull();
    await userEvent.keyboard(" ");
    await expect.poll(() => detailRow("row-0")).toBeNull();
    expect(treeOpen()).toBe("false");
    expect(api.store.getState().editing).toBeNull();
  });

  it("leaves Escape to content that calls preventDefault on it", async () => {
    const keepsEscape = ({ rowId }: Ctx): ReactNode => (
      <div data-detail-content={rowId}>
        <input aria-label={`Search ${rowId}`} onKeyDown={(event) => event.key === "Escape" && event.preventDefault()} />
      </div>
    );
    await mount({ detail: detailRows, renderDetail: keepsEscape });
    await openByKeyboard(1);
    await userEvent.click(page.getByRole("textbox", { name: "Search row-1" }));
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Search row-1");
  });

  it("closes an open popover first on Escape while focus sits on its trigger, and the next Escape leaves the detail", async () => {
    await mount();
    await openByKeyboard(1);
    const trigger = page.getByRole("button", { name: "Options row-1" }).element() as HTMLElement;
    await userEvent.click(trigger);
    await expect.poll(() => document.querySelector('[aria-label="Popup note row-1"]')).not.toBeNull();
    trigger.focus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[aria-label="Popup note row-1"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.activeElement).toBe(cellAt(1, "c1"));
  });
});

describe("detail rows: a nested gridcn in the detail", () => {
  it("moves only the nested cursor on arrows, and the chord toggles the nested detail only", async () => {
    const api = await mount({ detail: detailRows, renderDetail: nestedDetail(true) });
    api.actions.toggleDetail("row-1");
    await frame();
    await userEvent.click(cellAt(0, "c1"));
    const nested = nestedGrid("row-1");
    await userEvent.click(cellAt(0, "n0", nested));
    await userEvent.keyboard("{ArrowDown}");
    expect(api.store.getState().activeCell).toEqual({ row: 0, col: 1 });
    expect(document.activeElement).toBe(cellAt(1, "n0", nested));
    await userEvent.keyboard(CHORD);
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Detail of Person 1");
    expect(nested.contains(document.activeElement)).toBe(true);
    expect(detailRow("row-1")).not.toBeNull();
    expect(api.store.getState().detailExpanded).toEqual({ mode: "collapsed", ids: ["row-1"] });
    expect(await axeViolations()).toEqual([]);
  });

  it("cancels the nested edit on Escape and keeps focus in the nested grid", async () => {
    const api = await mount({ detail: detailRows, renderDetail: nestedDetail(false) });
    api.actions.toggleDetail("row-1");
    await frame();
    const nested = nestedGrid("row-1");
    await userEvent.click(cellAt(0, "n0", nested));
    await userEvent.keyboard("q");
    await expect.poll(() => nested.querySelector("input")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => nested.querySelector("input")).toBeNull();
    expect(nested.contains(document.activeElement)).toBe(true);
    expect(detailRow("row-1")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(nested.contains(document.activeElement)).toBe(true);
  });

  it("leaves Mod+Enter to the open editor of a nested grid: the host detail stays open", async () => {
    const api = await mount({ detail: detailRows, renderDetail: nestedDetail(false) });
    api.actions.toggleDetail("row-1");
    await frame();
    const nested = nestedGrid("row-1");
    await userEvent.click(cellAt(0, "n0", nested));
    await userEvent.keyboard("q");
    await expect.poll(() => nested.querySelector("input")).not.toBeNull();
    await userEvent.keyboard(CHORD);
    expect(detailRow("row-1")).not.toBeNull();
    expect(nested.contains(document.activeElement)).toBe(true);
  });

  it("lets the host close its detail on the chord when the nested grid has no detail to toggle", async () => {
    const api = await mount({ detail: detailRows, renderDetail: nestedDetail(false) });
    api.actions.toggleDetail("row-1");
    await frame();
    await userEvent.click(cellAt(1, "c2"));
    await userEvent.click(cellAt(0, "n0", nestedGrid("row-1")));
    await userEvent.keyboard(CHORD);
    await expect.poll(() => detailRow("row-1")).toBeNull();
    expect(document.activeElement).toBe(cellAt(1, "c2"));
  });
});
