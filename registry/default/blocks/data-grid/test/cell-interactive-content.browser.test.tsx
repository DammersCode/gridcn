import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { Checkbox } from "@/components/ui/checkbox";
import { DataGrid, type DataGridApi, type DataGridProps } from "../data-grid";
import type { ColumnDef } from "../types";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { settle } from "./scroll-origin.test-helper";
import "@/app/global.css";

const onButton = vi.fn();
const onPick = vi.fn();

const columns: ColumnDef<Row>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
  {
    id: "action",
    header: "Action",
    accessorKey: "name",
    type: "text",
    width: 160,
    renderCell: ({ rowId }) => (
      <button type="button" data-testid={`button-${rowId}`} onClick={() => onButton(rowId)}>
        Open
      </button>
    ),
  },
  {
    id: "active",
    header: "Active",
    accessorKey: "active",
    type: "checkbox",
    width: 120,
    renderCell: ({ rowId }) => (
      <button type="button" data-testid={`check-button-${rowId}`} onClick={() => onButton(rowId)}>
        Check
      </button>
    ),
  },
  { id: "site", header: "Site", accessorFn: (r) => `https://example.com/${r.id}`, type: "url", width: 160 },
  { id: "note", header: "Note", accessorKey: "name", type: "text", width: 140, renderCell: ({ rowId }) => <input aria-label={`Note ${rowId}`} data-testid={`input-${rowId}`} /> },
  { id: "link", header: "Link", accessorKey: "name", type: "text", width: 120, renderCell: ({ rowId }) => <a href={`#${rowId}`} data-testid={`link-${rowId}`}>Go</a> },
  { id: "pick", header: "Pick", accessorKey: "name", type: "text", width: 100, renderCell: ({ rowId }) => <Checkbox data-testid={`pick-${rowId}`} aria-label={`Pick ${rowId}`} onCheckedChange={(checked) => onPick(rowId, checked)} /> },
  { id: "flag", header: "Flag", accessorKey: "name", type: "text", width: 80, renderCell: ({ rowId }) => <span role="switch" aria-checked="false" aria-label={`Flag ${rowId}`} data-testid={`flag-${rowId}`}>off</span> },
  {
    id: "own",
    header: "Own",
    accessorKey: "name",
    type: "text",
    width: 100,
    renderCell: ({ rowId }) => (
      <span role="img" aria-label={`Star ${rowId}`} tabIndex={0} data-grid-control="" data-testid={`own-${rowId}`} onClick={() => onButton(rowId)} onKeyDown={(event) => event.key === "Enter" && onButton(rowId)}>
        *
      </span>
    ),
  },
];

async function mount(props: Partial<Extract<DataGridProps<Row>, { store?: undefined }>> = {}, rowCount = 10) {
  onButton.mockClear();
  onPick.mockClear();
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  const rows = makeRows(rowCount);
  await render(
    <div style={{ height: 400, width: 1000 }}>
      <DataGrid ref={apiRef} data={rows} columns={columns} getRowId={(r) => r.id} className="h-100" aria-label="People" {...props} />
    </div>,
  );
  await expect.poll(() => document.querySelector('[role="grid"]')).not.toBeNull();
  await settle();
  return { api: apiRef.current!, rows };
}

const cellOf = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)!.closest<HTMLElement>('[role="gridcell"]')!;
const button = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
const axeViolations = async () => (await axe.run(document.querySelector<HTMLElement>('[role="grid"]')!, { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length}`);

function doubleTap(target: Element) {
  const box = target.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  for (let i = 0; i < 2; i++) {
    target.dispatchEvent(new PointerEvent("pointerdown", init));
    document.dispatchEvent(new PointerEvent("pointerup", init));
  }
}

describe("interactive content in a cell", () => {
  it("gives a renderCell button its click and makes the cell active", async () => {
    await mount();
    const id = "row-2";
    await userEvent.click(button(`button-${id}`));
    expect(onButton).toHaveBeenCalledWith(id);
    await expect.poll(() => cellOf(`button-${id}`).hasAttribute("data-active")).toBe(true);
  });

  it("gives the button its click when the cell is already active", async () => {
    await mount();
    const id = "row-1";
    await userEvent.click(cellOf(`button-${id}`), { position: { x: 150, y: 5 } });
    await expect.poll(() => cellOf(`button-${id}`).hasAttribute("data-active")).toBe(true);
    await userEvent.click(button(`button-${id}`));
    expect(onButton).toHaveBeenCalledTimes(1);
  });

  it("leaves the value of an active checkbox cell alone when its button is clicked", async () => {
    const { api, rows } = await mount();
    const row = rows[3]!;
    await userEvent.click(cellOf(`check-button-${row.id}`), { position: { x: 110, y: 5 } });
    await expect.poll(() => cellOf(`check-button-${row.id}`).hasAttribute("data-active")).toBe(true);
    await userEvent.click(button(`check-button-${row.id}`));
    expect(onButton).toHaveBeenCalledWith(row.id);
    expect((api.store.getState().data as Row[]).find((r) => r.id === row.id)?.active).toBe(row.active);
  });

  it("opens no editor on a double-click of the button, and still reports the click and the double-click", async () => {
    const onCellClick = vi.fn();
    const onCellDoubleClick = vi.fn();
    const { api, rows } = await mount({ onCellClick, onCellDoubleClick });
    await userEvent.dblClick(button(`button-${rows[4]!.id}`));
    expect(onButton).toHaveBeenCalledTimes(2);
    expect(api.store.getState().editing).toBeNull();
    expect(onCellClick).toHaveBeenCalledTimes(2);
    expect(onCellDoubleClick).toHaveBeenCalledTimes(1);
    expect(onCellDoubleClick.mock.calls[0]![0]).toMatchObject({ rowId: rows[4]!.id, columnId: "action" });
  });

  it("presses a focused button on Enter and Space with no edit, and moves the active cell on an arrow key", async () => {
    const { api } = await mount();
    const id = "row-1";
    await userEvent.click(cellOf(`button-${id}`), { position: { x: 150, y: 5 } });
    await userEvent.tab();
    expect(document.activeElement).toBe(button(`button-${id}`));
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    expect(onButton).toHaveBeenCalledTimes(2);
    expect(api.store.getState().editing).toBeNull();
    expect(await axeViolations()).toEqual([]);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => api.store.getState().activeCell).toEqual({ row: 2, col: 1 });
  });

  it("presses a focused button in a checkbox cell on Enter and Space, and leaves the value alone", async () => {
    const onEditEnd = vi.fn();
    const { rows } = await mount({ onEditEnd });
    const row = rows[3]!;
    await userEvent.click(cellOf(`check-button-${row.id}`), { position: { x: 110, y: 5 } });
    await userEvent.tab();
    expect(document.activeElement).toBe(button(`check-button-${row.id}`));
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    expect(onButton).toHaveBeenCalledTimes(2);
    expect(onEditEnd).not.toHaveBeenCalled();
  });

  it("follows a focused link on Enter", async () => {
    const { api } = await mount();
    const reached = vi.fn((event: Event) => event.preventDefault());
    button("link-row-7").addEventListener("click", reached);
    button("link-row-7").focus();
    await userEvent.keyboard("{Enter}");
    expect(reached).toHaveBeenCalledTimes(1);
    expect(api.store.getState().editing).toBeNull();
  });

  it("selects the cell on a touch double-tap of a button, with no edit", async () => {
    const { api } = await mount();
    doubleTap(button("button-row-5"));
    await expect.poll(() => cellOf("button-row-5").hasAttribute("data-active")).toBe(true);
    expect(api.store.getState().editing).toBeNull();
  });

  it("flips no checkbox value on a touch double-tap of a button in a checkbox cell", async () => {
    const onEditEnd = vi.fn();
    await mount({ onEditEnd });
    doubleTap(button("check-button-row-5"));
    await expect.poll(() => cellOf("check-button-row-5").hasAttribute("data-active")).toBe(true);
    expect(onEditEnd).not.toHaveBeenCalled();
  });

  it("lets a renderCell input take the focus and the typed text", async () => {
    await mount();
    const input = button("input-row-6") as HTMLInputElement;
    await userEvent.click(input);
    expect(document.activeElement).toBe(input);
    await userEvent.keyboard("abc");
    expect(input.value).toBe("abc");
    expect(cellOf("input-row-6").hasAttribute("data-active")).toBe(true);
    expect(await axeViolations()).toEqual([]);
  });

  it("gives a renderCell link its click", async () => {
    await mount();
    const reached = vi.fn((event: Event) => event.preventDefault());
    button("link-row-7").addEventListener("click", reached);
    await userEvent.click(button("link-row-7"));
    expect(reached).toHaveBeenCalledTimes(1);
    expect(await axeViolations()).toEqual([]);
  });

  it("leaves Space on a focused link to the browser, which scrolls the grid one page and keeps the focus", async () => {
    const { api } = await mount({}, 200);
    const reached = vi.fn((event: Event) => event.preventDefault());
    button("link-row-2").addEventListener("click", reached);
    await userEvent.click(cellOf("link-row-2"), { position: { x: 100, y: 5 } });
    await userEvent.tab();
    expect(document.activeElement).toBe(button("link-row-2"));
    await userEvent.keyboard(" ");
    await expect.poll(() => document.querySelector('[role="grid"]')!.scrollTop).toBeGreaterThan(0);
    expect(document.activeElement).toBe(button("link-row-2"));
    expect(reached).not.toHaveBeenCalled();
    expect(api.store.getState().editing).toBeNull();
  });

  it("makes the cell of a link in another row active on Shift+Tab, with no scroll, and keeps the link focused through Space", async () => {
    const { api } = await mount({ columns: [columns[0]!, columns[5]!] }, 200);
    await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="6"] [data-column-id="name"]')!);
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const scrollTop = grid.scrollTop;
    const selection = api.store.getState().selection;
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(button("link-row-5"));
    await expect.poll(() => api.store.getState().activeCell).toEqual({ row: 5, col: 1 });
    expect(grid.scrollTop).toBe(scrollTop);
    expect(api.store.getState().selection).toBe(selection);
    expect(document.activeElement).toBe(button("link-row-5"));
    await userEvent.keyboard(" ");
    await expect.poll(() => grid.scrollTop).toBeGreaterThan(scrollTop);
    grid.scrollTop = 4000;
    await settle();
    expect(document.activeElement).toBe(button("link-row-5"));
    expect(button("link-row-5").isConnected).toBe(true);
  });

  it("moves the focus into a read-only cell's controls on Enter and F2, among them on Tab, and back to the cell on Escape", async () => {
    const pair: ColumnDef<Row> = {
      id: "pair",
      header: "Pair",
      accessorKey: "name",
      readOnly: true,
      width: 160,
      renderCell: ({ rowId }) => (
        <>
          <button type="button" tabIndex={-1} data-testid={`first-${rowId}`}>A</button>
          <button type="button" tabIndex={-1} data-testid={`second-${rowId}`}>B</button>
        </>
      ),
    };
    const { api } = await mount({ columns: [columns[0]!, pair] });
    const cell = cellOf("first-row-2");
    await userEvent.click(cell, { position: { x: 150, y: 5 } });
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(button("first-row-2"));
    await userEvent.tab();
    expect(document.activeElement).toBe(button("second-row-2"));
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(button("first-row-2"));
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(cell);
    await userEvent.keyboard("{F2}");
    expect(document.activeElement).toBe(button("first-row-2"));
    expect(api.store.getState().activeCell).toEqual({ row: 2, col: 1 });
    expect(api.store.getState().editing).toBeNull();
    await userEvent.tab();
    const keydown = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener("keydown", keydown);
    await userEvent.tab();
    window.removeEventListener("keydown", keydown);
    // at the last control the grid leaves Tab to the browser
    expect(keydown).toHaveLastReturnedWith(false);
  });

  it("returns the focus from a renderCell input to its cell on Escape", async () => {
    await mount();
    await userEvent.click(button("input-row-6"));
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(cellOf("input-row-6"));
  });

  it("gives a header button, a Base UI checkbox, and a data-grid-control element their own Enter and Space, with no edit and no sort", async () => {
    const onHeader = vi.fn();
    const { api } = await mount({
      columns: [columns[0]!],
      renderHeaderCell: (_ctx, defaultContent) => (
        <>
          {defaultContent}
          <button type="button" data-testid="head-button" onClick={() => onHeader("button")}>B</button>
          <Checkbox data-testid="head-check" aria-label="Head check" onCheckedChange={() => onHeader("check")} />
          <span role="img" aria-label="Head star" tabIndex={0} data-grid-control="" data-testid="head-own" onKeyDown={(event) => event.key === "Enter" && onHeader("own")}>*</span>
        </>
      ),
    });
    await userEvent.click(document.querySelector<HTMLElement>('[role="row"][data-grid-row-index="1"] [data-column-id="name"]')!);
    button("head-button").focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    button("head-check").focus();
    await userEvent.keyboard(" ");
    button("head-own").focus();
    await userEvent.keyboard("{Enter}");
    expect(onHeader.mock.calls.map(([name]) => name)).toEqual(["button", "button", "check", "own"]);
    expect(api.store.getState().editing).toBeNull();
    expect(api.store.getState().sortState).toEqual([]);
  });

  it("keeps the grid's keys on the marker header checkbox", async () => {
    const { api } = await mount({ rowMarkers: "checkbox" });
    const selectAll = () => document.querySelector<HTMLElement>('[data-grid-marker-header] [role="checkbox"]')!;
    const keydown = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener("keydown", keydown);
    selectAll().focus();
    await userEvent.keyboard(" ");
    window.removeEventListener("keydown", keydown);
    expect(keydown).toHaveLastReturnedWith(true);
    expect(api.store.getState().editing).toBeNull();
  });

  it("keeps Enter an edit on an editable cell that holds a control", async () => {
    const { api } = await mount();
    await userEvent.click(cellOf("button-row-1"), { position: { x: 150, y: 5 } });
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => api.store.getState().editing?.columnId).toBe("action");
  });

  it("gives a Base UI checkbox its click, its Space, and no editor on a double-click", async () => {
    const { api } = await mount();
    await userEvent.click(button("pick-row-3"));
    expect(onPick).toHaveBeenLastCalledWith("row-3", true);
    expect(cellOf("pick-row-3").hasAttribute("data-active")).toBe(true);
    await userEvent.keyboard(" ");
    expect(onPick).toHaveBeenLastCalledWith("row-3", false);
    await userEvent.keyboard("{Enter}");
    await userEvent.dblClick(button("pick-row-4"));
    expect(onPick).toHaveBeenCalledTimes(4);
    expect(api.store.getState().editing).toBeNull();
    expect(await axeViolations()).toEqual([]);
  });

  it("keeps a press on a display-only role element a cell press, so a double-click opens the editor", async () => {
    const { api } = await mount();
    await userEvent.dblClick(button("flag-row-2"));
    await expect.poll(() => api.store.getState().editing?.columnId).toBe("flag");
  });

  it("gives an element marked data-grid-control its click and its Enter, with no edit", async () => {
    const { api } = await mount();
    await userEvent.click(button("own-row-2"));
    expect(onButton).toHaveBeenCalledWith("row-2");
    expect(document.activeElement).toBe(button("own-row-2"));
    await userEvent.keyboard("{Enter}");
    expect(onButton).toHaveBeenCalledTimes(2);
    expect(api.store.getState().editing).toBeNull();
  });

  it("keeps a plain click on the url link a cell press", async () => {
    await mount();
    const link = document.querySelectorAll<HTMLAnchorElement>('[data-column-id="site"] a')[5]!;
    const reached = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener("click", reached);
    await userEvent.click(link);
    expect(reached).not.toHaveBeenCalled();
    expect(link.closest('[role="gridcell"]')!.hasAttribute("data-active")).toBe(true);
  });
});
