import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { dispatchGridAction } from "./use-grid-interaction";
import type { DataGridActions, DataGridStoreState } from "../store";
import type { GridAction } from "../types";
import { cellTypes } from "../cell-types/cell-types";

const data: readonly unknown[] = [
  { id: "a", name: "Alice" },
  { id: "b", name: "Bob" },
  { id: "c", name: "Charlie" },
];

const fakeColumns = [
  { id: "name", header: "Name" },
  { id: "qty", header: "Qty" },
];

function fakeStore(partial: Partial<DataGridStoreState>): StoreApi<DataGridStoreState> {
  return {
    getState: () =>
      ({
        data,
        viewIndex: [2, 1, 0], // view 0 -> data 2 (Charlie), view 1 -> data 1 (Bob), view 2 -> data 0 (Alice)
        visibleColumns: fakeColumns,
        getRowId: (row: { id: string }) => row.id,
        activeCell: { col: 1, row: 1 },
        readOnly: false,
        commands: null,
        ...partial,
      }) as DataGridStoreState,
  } as unknown as StoreApi<DataGridStoreState>;
}

function fakeActions(): DataGridActions {
  return { selectAll: vi.fn(), clearSelection: vi.fn() } as unknown as DataGridActions;
}

function dispatch(args: { action: string; commands?: DataGridStoreState["commands"]; activeCell?: { col: number; row: number } | null }) {
  const actions = fakeActions();
  const preventDefault = vi.fn();
  dispatchGridAction({
    action: args.action as GridAction,
    actions,
    storeApi: fakeStore({
      actions,
      commands: args.commands,
      activeCell: args.activeCell === undefined ? { col: 1, row: 1 } : args.activeCell,
    }),
    scrollRef: { current: null },
    scrollCellIntoView: vi.fn(),
    preventDefault,
  });
  return { actions, preventDefault };
}

describe("dispatchGridAction custom-command tier", () => {
  it("runs the command with the stable cell ids, the view row, the data row, and the api handle; prevents the default", () => {
    const run = vi.fn();
    const { actions, preventDefault } = dispatch({
      action: "saveAll",
      commands: { saveAll: { run } },
    });
    expect(run).toHaveBeenCalledTimes(1);
    const ctx = run.mock.calls[0]![0];
    expect(ctx.cell).toEqual({ rowId: "b", columnId: "qty" }); // view row 1 -> data row 1 (Bob), col 1
    expect(ctx.viewRowIndex).toBe(1);
    expect(ctx.row).toEqual({ id: "b", name: "Bob" });
    expect(ctx.readOnly).toBe(false);
    expect(ctx.api).toBeTruthy();
    expect(ctx.api.actions).toBe(actions);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it("a ref-less grid (no active cell) gets cell null, viewRowIndex null, and row undefined", () => {
    const run = vi.fn();
    dispatch({ action: "saveAll", commands: { saveAll: { run } }, activeCell: null });
    const ctx = run.mock.calls[0]![0];
    expect(ctx.cell).toBeNull();
    expect(ctx.viewRowIndex).toBeNull();
    expect(ctx.row).toBeUndefined();
  });

  it("when: false on a command with no built-in leaves the key alone — no run, no preventDefault", () => {
    const run = vi.fn();
    const { preventDefault } = dispatch({
      action: "saveAll",
      commands: { saveAll: { run, when: () => false } },
    });
    expect(run).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("when: false on a command named after a built-in runs the built-in", () => {
    const run = vi.fn();
    const { actions, preventDefault } = dispatch({ action: "selectAll", commands: { selectAll: { run, when: () => false } } });
    expect(run).not.toHaveBeenCalled();
    expect(actions.selectAll).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it("a command named after a built-in action shadows the built-in", () => {
    const run = vi.fn();
    const { actions } = dispatch({ action: "selectAll", commands: { selectAll: { run } } });
    expect(run).toHaveBeenCalledTimes(1);
    expect(actions.selectAll).not.toHaveBeenCalled();
  });

  it("a name with neither a case nor a command is a no-op and warns nothing (the config-time check warns)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    dispatch({ action: "unwired" });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("built-in dispatch is untouched when no commands are registered", () => {
    const { actions, preventDefault } = dispatch({ action: "selectAll" });
    expect(actions.selectAll).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });
});

describe("dispatchGridAction missing header trigger warning", () => {
  it("warns once per grid instance when openColumnFilter finds no trigger", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => (callback(0), 1));
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const actions = fakeActions();
    const storeApi = fakeStore({ actions, cellTypes: cellTypes as unknown as DataGridStoreState["cellTypes"], visibleColumns: [{ id: "name", header: "Name" }, { id: "qty", header: "Qty" }] as never });
    const run = () =>
      dispatchGridAction({
        action: "openColumnFilter",
        actions,
        storeApi,
        scrollRef: { current: { querySelector: () => null } as unknown as HTMLElement },
        scrollCellIntoView: vi.fn(),
        preventDefault: vi.fn(),
      });
    run();
    run();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("renderHeaderFilter");
    warn.mockRestore();
    vi.unstubAllGlobals();
  });
});
