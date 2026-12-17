import { StrictMode, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataGridProvider, useDataGridActions, useDataGridInternalActions, useDataGridStore, type DataGridProviderProps } from "../store";
import type { ColumnDef } from "../types";

type Row = { id: string; name: string; done: boolean };
type Props = Partial<DataGridProviderProps<Row>>;

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "done", header: "Done", accessorKey: "done", type: "checkbox", validate: (v, row) => (v === false && row.id === "2" ? "locked" : null) },
];
const rows: Row[] = [{ id: "1", name: "a", done: false }, { id: "2", name: "b", done: true }];

const setup = (initial: Props = {}, strict = false) => {
  const log: string[] = [];
  let props = initial;
  const wrapper = ({ children }: { children: ReactNode }) => {
    const grid = (
      <DataGridProvider<Row>
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        onEditStart={({ rowId, columnId }) => log.push(`start ${rowId}:${columnId}`)}
        onEditEnd={({ rowId, columnId, result }) => log.push(`${result} ${rowId}:${columnId}`)}
        {...props}
      >
        {children}
      </DataGridProvider>
    );
    return strict ? <StrictMode>{grid}</StrictMode> : grid;
  };
  const view = renderHook(() => ({ actions: useDataGridActions(), internal: useDataGridInternalActions(), editing: useDataGridStore((s) => s.editing) }), { wrapper });
  const set = (next: Props) => {
    props = { ...props, ...next };
    view.rerender();
  };
  const startAt = (row: number) => act(() => view.result.current.actions.startEditingAt({ row, col: 0 }));
  return { ...view, log, set, startAt };
};

describe("onEditStart", () => {
  it("reports the cell after the editor opened", () => {
    const onEditStart = vi.fn();
    const { startAt } = setup({ onEditStart });

    startAt(1);

    expect(onEditStart.mock.calls).toEqual([[{ rowId: "2", columnId: "name", viewRowIndex: 1, viewColumnIndex: 0 }]]);
  });

  it("fires only once the edit starts: not for a veto, and after an async gate allowed it", async () => {
    let allow!: (verdict: boolean) => void;
    const { log, set, startAt } = setup({ onBeforeEditStart: () => false });
    startAt(0);
    expect(log).toEqual([]);

    set({ onBeforeEditStart: () => new Promise<boolean>((resolve) => (allow = resolve)) });
    startAt(0);
    expect(log).toEqual([]);
    await act(async () => allow(true));
    expect(log).toEqual(["start 1:name"]);
  });

  it.each<{ name: string; end: (grid: ReturnType<typeof setup>) => void; last: string }>([
    { name: "a commit", end: ({ result }) => act(() => result.current.actions.commitEditing("x")), last: "commit 1:name" },
    { name: "Escape", end: ({ result }) => act(() => result.current.actions.cancelEditing()), last: "cancel 1:name" },
    { name: "a grid that turns read-only", end: ({ set }) => set({ readOnly: true }), last: "cancel 1:name" },
    { name: "a deleted row", end: ({ set }) => set({ data: rows.slice(1) }), last: "cancel 1:name" },
    { name: "an unmount", end: ({ unmount }) => unmount(), last: "cancel 1:name" },
  ])("is followed by exactly one end after $name, also under StrictMode", ({ end, last }) => {
    for (const strict of [false, true]) {
      const grid = setup({}, strict);
      grid.startAt(0);
      end(grid);
      grid.unmount();
      expect(grid.log).toEqual(["start 1:name", last]);
    }
  });

  it("ends the replaced session before it starts the new one", () => {
    const { log, startAt } = setup();

    startAt(0);
    startAt(1);

    expect(log).toEqual(["start 1:name", "cancel 1:name", "start 2:name"]);
  });

  it("pairs a checkbox toggle and stays silent for a refused one", () => {
    const { log, result } = setup();

    act(() => result.current.internal._activateCellAt({ row: 0, col: 1 }));
    act(() => result.current.internal._activateCellAt({ row: 1, col: 1 }));

    expect(log).toEqual(["start 1:done", "commit 1:done"]);
  });

  it("pairs the edit of the spare row", () => {
    const { log, result } = setup({ spareRow: true, createRow: () => ({ id: "new", name: "", done: false }) });

    act(() => result.current.actions.startEditingAt({ row: 2, col: 0 }));
    act(() => result.current.actions.commitEditing("x"));
    act(() => result.current.actions.startEditingAt({ row: 3, col: 0 }));
    act(() => result.current.actions.cancelEditing());

    expect(log).toEqual(["start new:name", "commit new:name", "start new:name", "cancel new:name"]);
  });

  it("does not end an open edit on unmount without the callback, as before", () => {
    const onEditEnd = vi.fn();
    const { startAt, unmount } = setup({ onEditStart: undefined, onEditEnd });
    startAt(0);

    unmount();

    expect(onEditEnd).not.toHaveBeenCalled();
  });

  it("reports a throw and keeps the editor open", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { result, startAt } = setup({ onEditStart: () => { throw new Error("boom"); } });

    startAt(0);

    expect(result.current.editing).not.toBeNull();
    expect(reported.mock.calls.length + error.mock.calls.length).toBeGreaterThan(0);
    vi.unstubAllGlobals();
    error.mockRestore();
  });
});
