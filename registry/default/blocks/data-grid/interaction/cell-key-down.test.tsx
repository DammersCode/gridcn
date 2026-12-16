import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "../store";
import type { DataGridKeyDownCtx, OnCellKeyDown } from "../store/key-props";
import { rowIdAtViewRow } from "../store/view-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent: string | null; name: string; note: string };
const rows: Row[] = [
  { id: "a", parent: null, name: "Alpha", note: "x" },
  { id: "a1", parent: "a", name: "Apple", note: "y" },
  { id: "b", parent: null, name: "Beta", note: "z" },
];
const base: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "note", header: "Note", accessorKey: "note", type: "text" },
];

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

function mount({ columns = base, onCellKeyDown, direction, ...props }: { columns?: ColumnDef<Row, unknown>[]; onCellKeyDown?: OnCellKeyDown<Row>; direction?: "rtl" } & Record<string, unknown> = {}) {
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    store = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(row: Row) => row.id} onCellKeyDown={onCellKeyDown} {...props}>
      <Probe />
      <DataGridRoot aria-label="Fruit" direction={direction}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
  const grid = screen.getByRole(props["tree"] || props["defaultGroupBy"] ? "treegrid" : "grid");
  const at = (col: number, row = 0) => act(() => store.getState().actions.selectCellAt({ col, row }));
  /** True when the grid left the browser default alone. */
  const press = (init: { key: string; shiftKey?: boolean; isComposing?: boolean }, target: Element = grid) => {
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.keyDown(target, init);
    });
    return notPrevented;
  };
  return { store, at, press, ids: () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row)) };
}

const veto = (key: string) => vi.fn((ctx: DataGridKeyDownCtx<Row>) => (ctx.event.key === key ? false : undefined));

describe("onCellKeyDown", () => {
  it("lets a column veto Enter while another column still edits, with no preventDefault", () => {
    const columns = [{ ...base[0]!, onCellKeyDown: veto("Enter") }, base[1]!];
    const grid = mount({ columns });
    grid.at(0);
    expect(grid.press({ key: "Enter" })).toBe(true);
    expect(grid.store.getState().editing).toBeNull();
    grid.at(1);
    expect(grid.press({ key: "Enter" })).toBe(false);
    expect(grid.store.getState().editing).not.toBeNull();
  });

  it("reports the action, the cell, the column, and the row", () => {
    const hook = vi.fn();
    const grid = mount({ onCellKeyDown: hook });
    grid.at(1, 2);
    grid.press({ key: "ArrowDown" });
    const ctx = hook.mock.calls[0]![0] as DataGridKeyDownCtx<Row>;
    const { column, ...cell } = ctx.cell!;
    expect([ctx.action, cell, column.id, ctx.column?.id, ctx.editing, ctx.event.key]).toEqual(["moveDown", { value: "z", row: rows[2], rowId: "b", columnId: "note", viewRowIndex: 2, viewColumnIndex: 1 }, "note", "note", false, "ArrowDown"]);
    expect(ctx).not.toHaveProperty("row");
    expect(ctx.api.store.getState()).toBe(grid.store.getState());
  });

  it("reports a key on a group row with cell null and the active column", () => {
    const hook = vi.fn();
    const grid = mount({ onCellKeyDown: hook, defaultGroupBy: ["note"] });
    grid.at(0, 0);
    grid.press({ key: "ArrowDown" });
    const ctx = hook.mock.calls[0]![0] as DataGridKeyDownCtx<Row>;
    expect([ctx.cell, ctx.column?.id, ctx.action]).toEqual([null, "name", "moveDown"]);
  });

  it("names the logical action of an arrow under RTL", () => {
    const hook = vi.fn();
    const grid = mount({ onCellKeyDown: hook, direction: "rtl" });
    grid.at(0);
    grid.press({ key: "ArrowRight" });
    expect(hook.mock.calls[0]![0].action).toBe("moveLeft");
  });

  it("stops type-to-replace on a vetoed printable key", () => {
    const hook = veto("q");
    const grid = mount({ onCellKeyDown: hook });
    grid.at(0);
    expect(grid.press({ key: "q" })).toBe(true);
    expect(hook.mock.calls[0]![0].action).toBe("typeToReplace");
    expect(grid.store.getState().editing).toBeNull();
  });

  it("stops Enter from opening a tree parent", () => {
    const grid = mount({ readOnly: true, tree: treeData, getParentId: (row: Row) => row.parent, onCellKeyDown: veto("Enter") });
    grid.at(0);
    grid.press({ key: "Enter" });
    expect(grid.ids()).toEqual(["a", "b"]);
  });

  it("runs the column hook first, and its false skips the grid hook", () => {
    const order: string[] = [];
    const columns = [{ ...base[0]!, onCellKeyDown: (ctx: DataGridKeyDownCtx<Row>) => (order.push("column"), ctx.event.key === "x" ? false : undefined) }, base[1]!];
    const grid = mount({ columns, onCellKeyDown: () => void order.push("grid") });
    grid.at(0);
    grid.press({ key: "ArrowDown" });
    grid.press({ key: "x" });
    expect(order).toEqual(["column", "grid", "column"]);
  });

  it("reports editing keys with editing true, and a vetoed command key runs no command", () => {
    const run = vi.fn();
    const hook = veto("s");
    const grid = mount({ onCellKeyDown: hook, commands: { save: { run, scope: "editing", keys: ["shift+s"] } } });
    grid.at(0);
    grid.press({ key: "F2" });
    const input = screen.getByRole("textbox");
    grid.press({ key: "s", shiftKey: true }, input);
    const ctx = hook.mock.calls.at(-1)![0];
    expect([ctx.editing, ctx.action]).toEqual([true, "save"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("reports a header key with cell null and the header's column", () => {
    const hook = vi.fn();
    mount({ onCellKeyDown: hook });
    const header = document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="note"]')!;
    act(() => void fireEvent.keyDown(header, { key: "ArrowDown", shiftKey: true, altKey: true }));
    const ctx = hook.mock.calls[0]![0] as DataGridKeyDownCtx<Row>;
    expect([ctx.cell, ctx.column?.id, ctx.action]).toEqual([null, "note", "openColumnMenu"]);
  });

  it("never reports a composition key", () => {
    const hook = vi.fn();
    const grid = mount({ onCellKeyDown: hook });
    grid.at(0);
    grid.press({ key: "a", isComposing: true });
    expect(hook).not.toHaveBeenCalled();
  });

  it("reports a throw once per grid and column, and the grid acts on the key", () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const columns = [{ ...base[0]!, onCellKeyDown: () => { throw new Error("column"); } }, base[1]!];
    const grid = mount({ columns, onCellKeyDown: () => { throw new Error("grid"); } });
    grid.at(0);
    expect(grid.press({ key: "ArrowDown" })).toBe(false);
    grid.press({ key: "ArrowUp" });
    return Promise.resolve().then(() => {
      expect(report.mock.calls.map(([error]) => (error as Error).message)).toEqual(["column", "grid"]);
      expect(grid.store.getState().activeCell).toEqual({ col: 0, row: 0 });
    });
  });

  it("reports no action for keys the cell's controls take: Enter into a control, Escape and Tab inside one", () => {
    const hook = vi.fn();
    const columns = [{ ...base[0]!, readOnly: true, renderCell: () => (<><button type="button">One</button><button type="button">Two</button></>) }, base[1]!];
    const grid = mount({ columns, onCellKeyDown: hook });
    grid.at(0);
    const cell = screen.getAllByRole("button", { name: "One" })[0]!.closest<HTMLElement>('[role="gridcell"]')!;
    act(() => cell.focus());
    grid.press({ key: "Enter" }, cell);
    expect(document.activeElement?.textContent).toBe("One");
    grid.press({ key: "Tab" }, document.activeElement!);
    expect(document.activeElement?.textContent).toBe("Two");
    grid.press({ key: "Escape" }, document.activeElement!);
    expect(document.activeElement).toBe(cell);
    expect(hook.mock.calls.map(([ctx]) => [ctx.event.key, ctx.action])).toEqual([["Enter", null], ["Tab", null], ["Escape", null]]);
  });

  it("reports a rejection of an async hook once per grid and column", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const columns = [{ ...base[0]!, onCellKeyDown: (async () => { throw new Error("column"); }) as unknown as OnCellKeyDown<Row> }, base[1]!];
    const grid = mount({ columns, onCellKeyDown: (async () => { throw new Error("grid"); }) as unknown as OnCellKeyDown<Row> });
    grid.at(0);
    grid.press({ key: "ArrowDown" });
    grid.press({ key: "ArrowUp" });
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(100);
    expect(report.mock.calls.map(([error]) => (error as Error).message).sort()).toEqual(["column", "grid"]);
    warn.mockRestore();
    vi.useRealTimers();
  });

  it("warns once in development when a hook returns a promise, and the grid acts on the key", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = mount({ onCellKeyDown: (async () => false) as unknown as OnCellKeyDown<Row> });
    grid.at(0);
    expect(grid.press({ key: "ArrowDown" })).toBe(false);
    grid.press({ key: "ArrowDown" });
    expect(warn.mock.calls.filter(([text]) => String(text).includes("onCellKeyDown returned a promise"))).toHaveLength(1);
    warn.mockRestore();
  });
});
