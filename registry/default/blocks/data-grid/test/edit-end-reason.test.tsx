import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef } from "../types";
import { DataGrid, DataGridProvider, type DataGridSyncProps } from "../data-grid";
import { useDataGridActions } from "../store";

type Row = { id: string; name: string; qty: number };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

const rows = (): Row[] => [
  { id: "1", name: "Row 0", qty: 0 },
  { id: "2", name: "Row 1", qty: 1 },
  { id: "3", name: "Row 2", qty: 2 },
];

afterEach(cleanup);

// jsdom performs no layout; drive useRowWindow's viewport math by stubbing clientHeight.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return 360;
    },
  });
});

function setup(initial: Partial<DataGridSyncProps<Row>> = {}) {
  const onEditEnd = vi.fn();
  let props = initial;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataGridProvider data={rows()} columns={columns} getRowId={(r) => r.id} onEditEnd={onEditEnd} {...props}>
      {children}
    </DataGridProvider>
  );
  const view = renderHook(useDataGridActions, { wrapper });
  const set = (next: Partial<DataGridSyncProps<Row>>) => {
    props = { ...props, ...next };
    view.rerender();
  };
  return { ...view, onEditEnd, set };
}

describe("onEditEnd reason", () => {
  it("reports a commit with no reason", () => {
    const { result, onEditEnd } = setup();
    act(() => result.current.startEditingAt({ row: 0, col: 0 }));
    act(() => result.current.commitEditing("x"));
    expect(onEditEnd.mock.calls).toStrictEqual([[{ rowId: "1", columnId: "name", viewRowIndex: 0, viewColumnIndex: 0, result: "commit" }]]);
  });

  it("reports column-gone when the edited column leaves columns", () => {
    const { result, onEditEnd, set } = setup();
    act(() => result.current.startEditingAt({ row: 0, col: 1 }));
    set({ columns: columns.slice(0, 1) });
    expect(onEditEnd.mock.calls).toEqual([[{ rowId: "1", columnId: "qty", viewRowIndex: 0, viewColumnIndex: 1, result: "cancel", reason: "column-gone" }]]);
  });

  it("reports unmount when the grid unmounts during an edit", () => {
    const { result, onEditEnd, unmount } = setup({ onEditStart: () => {} });
    act(() => result.current.startEditingAt({ row: 1, col: 0 }));
    unmount();
    expect(onEditEnd.mock.calls).toEqual([[{ rowId: "2", columnId: "name", viewRowIndex: 1, viewColumnIndex: 0, result: "cancel", reason: "unmount" }]]);
  });

  it("reports empty when the spare row gets an empty value", () => {
    const { result, onEditEnd } = setup({ spareRow: true, createRow: () => ({ id: "new", name: "", qty: 0 }) });
    act(() => result.current.startEditingAt({ row: 3, col: 0 }));
    act(() => result.current.commitEditing(""));
    expect(onEditEnd.mock.calls).toEqual([[{ rowId: "new", columnId: "name", viewRowIndex: 3, viewColumnIndex: 0, result: "cancel", reason: "empty" }]]);
  });
});

describe("onEditEnd reason from the editor", () => {
  function openEditor(data: Row[], onEditEnd: () => void) {
    const view = render(<DataGrid data={data} columns={columns} getRowId={(r) => r.id} onEditEnd={onEditEnd} />);
    fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
    fireEvent.keyDown(screen.getByRole("grid"), { key: "F2" });
    const input = screen.getByRole<HTMLInputElement>("textbox");
    fireEvent.change(input, { target: { value: "typed" } });
    return { ...view, input };
  }

  it("reports escape when the user presses Escape in the editor", () => {
    const onEditEnd = vi.fn();
    const { input } = openEditor(rows(), onEditEnd);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onEditEnd.mock.calls).toEqual([[{ rowId: "1", columnId: "name", viewRowIndex: 0, viewColumnIndex: 0, result: "cancel", reason: "escape" }]]);
  });

  it("reports row-gone with the typed draft when a new data array drops the edited row", () => {
    const onEditEnd = vi.fn();
    const data = rows();
    const { rerender } = openEditor(data, onEditEnd);
    rerender(<DataGrid data={data.slice(1)} columns={columns} getRowId={(r) => r.id} onEditEnd={onEditEnd} />);
    expect(onEditEnd.mock.calls).toEqual([[{ rowId: "1", columnId: "name", viewRowIndex: 0, viewColumnIndex: 0, result: "cancel", reason: "row-gone", draft: "typed" }]]);
  });
});
