import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "../store";

type Row = { id: string; name: string };
const columns: ColumnDef<Row, unknown>[] = [
  {
    id: "pair",
    header: "Pair",
    accessorKey: "name",
    readOnly: true,
    renderCell: ({ rowId }) => (
      <>
        <button type="button" tabIndex={-1}>{`A ${rowId}`}</button>
        <button type="button" tabIndex={-1}>{`B ${rowId}`}</button>
        <input aria-label={`C ${rowId}`} />
      </>
    ),
  },
  { id: "name", header: "Name", accessorKey: "name" },
];
const rows: Row[] = [
  { id: "r0", name: "N0" },
  { id: "r1", name: "N1" },
];

afterEach(cleanup);
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

function mount(props: Record<string, unknown> = {}) {
  let api!: StoreApi<DataGridStoreState>;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} data={rows} getRowId={(row: Row) => row.id} {...props}>
      <Probe />
      <DataGridRoot aria-label="Pairs">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
  act(() => api.getState().actions.selectCellAt({ col: 0, row: 0 }));
  const first = screen.getByRole("button", { name: "A r0" });
  const cell = first.closest<HTMLElement>('[role="gridcell"]')!;
  cell.focus();
  const press = (target: HTMLElement, key: string) => act(() => void fireEvent.keyDown(target, { key }));
  return { api: () => api.getState(), cell, first, press };
}

describe("keys into and inside the controls of a read-only cell", () => {
  it("moves the focus to the first control on Enter", () => {
    const grid = mount();
    grid.press(grid.cell, "Enter");
    expect(document.activeElement).toBe(grid.first);
  });

  it("keeps the focus on the cell when the keymap takes Enter off edit", () => {
    const grid = mount({ keymap: { edit: ["F2"] } });
    grid.press(grid.cell, "Enter");
    expect(document.activeElement).toBe(grid.cell);
    grid.press(grid.cell, "F2");
    expect(document.activeElement).toBe(grid.first);
  });

  it("runs an edit or cancel command in place of the focus moves, and leaves Escape to an input under a cancel command", () => {
    const edit = vi.fn();
    const cancel = vi.fn();
    const grid = mount({ commands: { edit: { run: edit }, cancel: { run: cancel } } });
    grid.press(grid.cell, "Enter");
    expect(edit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(grid.cell);
    grid.first.focus();
    grid.press(grid.first, "Escape");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(grid.first);
    const input = screen.getByRole("textbox", { name: "C r0" });
    input.focus();
    grid.press(input, "Escape");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);
  });

  it("moves the active cell on a Tab that the keymap binds to moveRight", () => {
    const grid = mount({ keymap: { moveRight: ["ArrowRight", "Tab"] } });
    grid.first.focus();
    grid.press(grid.first, "Tab");
    expect(grid.api().activeCell).toEqual({ row: 0, col: 1 });
  });
});
