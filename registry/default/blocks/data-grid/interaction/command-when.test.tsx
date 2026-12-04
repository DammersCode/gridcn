import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGrid } from "../data-grid";
import type { ColumnDef, DataGridApi, DataGridPlugin, GridCommand, Keymap } from "../types";
import { useDataGridFill } from "../../data-grid-fill/use-data-grid-fill";
import { useDataGridHistory } from "../../data-grid-history/use-data-grid-history";

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
});
afterEach(cleanup);

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [
  { id: "1", name: "Ada" },
  { id: "2", name: "Bob" },
];

function setup(props: { commands?: Record<string, GridCommand<Row>>; keymap?: Keymap; readOnly?: boolean; plugins?: DataGridPlugin<Row>[]; onDataChange?: () => void }) {
  const onActiveCellChange = vi.fn();
  render(<DataGrid data={rows} columns={columns} getRowId={(r) => r.id} onActiveCellChange={onActiveCellChange} {...props} />);
  const grid = screen.getByRole("grid");
  act(() => {
    fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
  });
  /** True when the grid left the browser default alone. */
  const press = (event: { key: string; ctrlKey?: boolean; shiftKey?: boolean }) => {
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.keyDown(grid, event);
    });
    return notPrevented;
  };
  return { press, onActiveCellChange };
}

describe("GridCommand.when", () => {
  it("false on a command named after a built-in runs the built-in", () => {
    const run = vi.fn();
    const { press, onActiveCellChange } = setup({ commands: { moveDown: { run, when: () => false } } });
    onActiveCellChange.mockClear();
    expect(press({ key: "ArrowDown" })).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(onActiveCellChange).toHaveBeenCalledWith(expect.objectContaining({ rowId: "2" }));
  });

  it("false on an editing command named after a built-in leaves the key to the editor", () => {
    const run = vi.fn();
    const { press, onActiveCellChange } = setup({ commands: { moveDown: { run, when: () => false, scope: "always" } } });
    press({ key: "F2" });
    const input = screen.getByRole("textbox");
    onActiveCellChange.mockClear();
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.keyDown(input, { key: "ArrowDown" });
    });
    expect(notPrevented).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(onActiveCellChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).not.toBeNull();
  });

  it("false on an editing command named after a built-in runs nothing through runShortcut during an edit", () => {
    const run = vi.fn();
    const ref = { current: null as DataGridApi<Row> | null };
    const onActiveCellChange = vi.fn();
    render(<DataGrid ref={ref} data={rows} columns={columns} getRowId={(r) => r.id} onActiveCellChange={onActiveCellChange} commands={{ moveDown: { run, when: () => false, scope: "always" } }} />);
    act(() => ref.current!.store.getState().actions.selectCellAt({ col: 0, row: 0 }));
    act(() => ref.current!.store.getState().actions.startEditingAt({ col: 0, row: 0 }));
    onActiveCellChange.mockClear();
    act(() => ref.current!.runShortcut("moveDown"));
    expect(onActiveCellChange).not.toHaveBeenCalled();
    expect(ref.current!.store.getState().editing).not.toBeNull();
  });

  it("false on a custom command releases its key to the built-in that shares it", () => {
    const run = vi.fn();
    const when = vi.fn(() => false);
    const { press } = setup({ commands: { openRow: { run, when, keys: ["Enter"] } } });
    expect(press({ key: "Enter" })).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(when).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).not.toBeNull();
  });

  it("true runs the command once and asks when once", () => {
    const run = vi.fn();
    const when = vi.fn(() => true);
    const { press } = setup({ commands: { openRow: { run, when, keys: ["Enter"] } } });
    expect(press({ key: "Enter" })).toBe(false);
    expect([run.mock.calls.length, when.mock.calls.length]).toEqual([1, 1]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("false on a custom command with no built-in behind its key leaves the key to the browser", () => {
    const run = vi.fn();
    const { press } = setup({ commands: { saveRow: { run, when: () => false, keys: ["mod+s"] } } });
    expect(press({ key: "s", ctrlKey: true })).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("fill and history keys on a read-only grid", () => {
  function Grid({ disabled = false, onDataChange }: { disabled?: boolean; onDataChange: () => void }) {
    const fill = useDataGridFill({ enableFill: !disabled });
    const history = useDataGridHistory<Row>();
    return <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} readOnly onDataChange={onDataChange} plugins={[fill.plugin as DataGridPlugin<Row>, history.plugin]} />;
  }

  it("keeps Ctrl+D, Ctrl+R, Ctrl+Z, and Ctrl+Y from the browser and writes nothing", () => {
    const onDataChange = vi.fn();
    render(<Grid onDataChange={onDataChange} />);
    const grid = screen.getByRole("grid");
    act(() => {
      fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
    });
    for (const key of ["d", "r", "z", "y"]) {
      let notPrevented = true;
      act(() => {
        notPrevented = fireEvent.keyDown(grid, { key, ctrlKey: true });
      });
      expect(notPrevented, key).toBe(false);
    }
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("leaves Ctrl+D to the browser while fill is disabled", () => {
    render(<Grid disabled onDataChange={vi.fn()} />);
    const grid = screen.getByRole("grid");
    act(() => {
      fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
    });
    expect(fireEvent.keyDown(grid, { key: "d", ctrlKey: true })).toBe(true);
  });
});
