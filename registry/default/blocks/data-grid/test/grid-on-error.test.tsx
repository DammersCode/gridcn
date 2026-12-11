import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef, type GridErrorEvent } from "../data-grid";
import { emitAddonError, emitGridError } from "../data-grid-sdk";
import { useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from "../store";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { useDataGridViews, type UseDataGridViewsOptions, type UseDataGridViewsResult } from "@/registry/default/blocks/data-grid-views/use-data-grid-views";
import { useDataGridServerAggregate, type ServerAggregateResult } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-server-aggregate";
import { createCommentEngine } from "@/registry/default/blocks/data-grid-comments/comment-engine";
import { createCommentsMount } from "@/registry/default/blocks/data-grid-comments/comments-mount";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

let reportError: ReturnType<typeof vi.fn>;
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mountSaving(props: Partial<DataGridSyncProps<Row>>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[{ id: "a", name: "A" }]} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  const state = () => api!.getState();
  act(() => state().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X"));
  return state;
}

describe("grid onError", () => {
  it("receives a refused save once with the rows and the label message, and the grid still reverts and marks the row", async () => {
    const onError = vi.fn();
    const failure = new Error("down");
    const state = mountSaving({ onSave: () => Promise.reject(failure), onError });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith({ code: "save-refused", message: "1 row not saved", rowIds: ["a"], error: failure });
    expect(state().saveStatus.get("a")).toBe("failed");
    expect((state().data as Row[])[0]!.name).toBe("A");
  });

  it("gets save-timeout for a save past saveTimeoutMs", async () => {
    const onError = vi.fn();
    mountSaving({ onSave: () => new Promise(() => {}), saveTimeoutMs: 10, onError });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "save-timeout", rowIds: ["a"] });
  });

  it("gets error null for a refusal the server answered", async () => {
    const onError = vi.fn();
    mountSaving({ onSave: () => Promise.resolve({ rejected: [{ rowId: "a" }] }), onError });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "save-refused", error: null });
  });

  it("stays silent when onSaveRejected handles the refusal", async () => {
    const onError = vi.fn();
    const onSaveRejected = vi.fn();
    mountSaving({ onSave: () => Promise.reject(new Error("down")), onError, onSaveRejected });
    await waitFor(() => expect(onSaveRejected).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(onError).not.toHaveBeenCalled();
  });

  it("takes its message from labels", async () => {
    const onError = vi.fn();
    mountSaving({ onSave: () => Promise.reject(new Error("down")), onError, labels: { grid: { saveRejected: (count: number) => `${count} nicht gespeichert` } } });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0].message).toBe("1 nicht gespeichert");
  });

  it.each([
    ["a throw", () => {
      throw new Error("toast failed");
    }],
    ["a rejection", () => Promise.reject(new Error("toast failed"))],
  ])("sends %s of onError to reportError", async (_label, onError) => {
    mountSaving({ onSave: () => Promise.reject(new Error("down")), onError });
    await waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    expect(String(reportError.mock.calls[0]![0])).toContain("toast failed");
  });

  it("delivers on a microtask, outside the emitting call", () => {
    const onError = vi.fn();
    emitGridError({ getState: () => ({ onError }) }, { code: "load-failed", message: "x", error: null });
    expect(onError).not.toHaveBeenCalled();
  });

  it("runs the fallback without a store or without onError, and passes a plugin's code and message through", async () => {
    const fallback = vi.fn();
    emitGridError(null, { code: "load-failed", message: "x", error: null }, fallback);
    emitGridError({ getState: () => ({}) }, { code: "load-failed", message: "x", error: null }, fallback);
    expect(fallback).toHaveBeenCalledTimes(2);
    const onError = vi.fn();
    emitGridError({ getState: () => ({ onError }) }, { code: "my-plugin-failed", message: "Could not sync.", error: null });
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith({ code: "my-plugin-failed", message: "Could not sync.", error: null });
  });
});

describe("emitAddonError", () => {
  const event = { code: "load-failed", message: "x", error: null } as const;

  it("sends the event to the add-on's onError in place of the grid's", async () => {
    const own = vi.fn();
    const grid = vi.fn();
    emitAddonError(own, { getState: () => ({ onError: grid }) }, event);
    await Promise.resolve();
    expect(own).toHaveBeenCalledWith(event);
    expect(grid).not.toHaveBeenCalled();
  });

  it("sends the event to the grid's onError without an add-on onError, else runs the fallback", async () => {
    const grid = vi.fn();
    const fallback = vi.fn();
    emitAddonError(undefined, { getState: () => ({ onError: grid }) }, event, fallback);
    emitAddonError(undefined, null, event, fallback);
    await Promise.resolve();
    expect(grid).toHaveBeenCalledWith(event);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("runs a retry that the handler calls at once one microtask later", async () => {
    const retry = vi.fn();
    let callsInHandler = -1;
    emitAddonError(
      (received) => {
        received.retry?.();
        callsInHandler = retry.mock.calls.length;
      },
      null,
      { ...event, retry },
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(callsInHandler).toBe(0);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("sends a throw of the add-on's onError to reportError and not to the grid's onError", async () => {
    const grid = vi.fn();
    const failure = new Error("toast failed");
    expect(() =>
      emitAddonError(
        () => {
          throw failure;
        },
        { getState: () => ({ onError: grid }) },
        event,
      ),
    ).not.toThrow();
    await Promise.resolve();
    expect(reportError).toHaveBeenCalledWith(failure);
    expect(grid).not.toHaveBeenCalled();
  });
});

describe("load-failed from useDataGridServerRows", () => {
  function ServerGrid({ onError, hookOnError, fetchRows }: { onError?: (event: GridErrorEvent) => void; hookOnError?: (error: unknown) => void; fetchRows: () => Promise<{ rows: Row[]; totalRowCount: number }> }) {
    const server = useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows, onError: hookOnError });
    const [shown, setShown] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setShown(false)}>hide</button>
        <button type="button" onClick={server.refresh}>refresh</button>
        {shown && (
          <DataGridProvider columns={columns} onError={onError} {...server.providerProps}>
            <DataGridRoot aria-label="Rows" {...server.rootProps} />
          </DataGridProvider>
        )}
      </>
    );
  }

  it("reaches the grid's onError with retry, and retry fetches again", async () => {
    const onError = vi.fn();
    let calls = 0;
    const fetchRows = () => (++calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve({ rows: [{ id: "a", name: "A" }], totalRowCount: 1 }));
    render(<ServerGrid onError={onError} fetchRows={fetchRows} />);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const event = onError.mock.calls[0]![0] as GridErrorEvent;
    expect(event).toMatchObject({ code: "load-failed", message: "Could not load rows." });
    expect(screen.getByText("Could not load rows.")).toBeInTheDocument();
    act(() => event.retry!());
    await waitFor(() => expect(screen.queryByText("Could not load rows.")).toBeNull());
    // the second fetch starts in a passive effect, which can run after the error text leaves the DOM
    await waitFor(() => expect(calls).toBe(2));
  });

  it("leaves the grid's onError alone when the hook has its own onError", async () => {
    const onError = vi.fn();
    const hookOnError = vi.fn();
    render(<ServerGrid onError={onError} hookOnError={hookOnError} fetchRows={() => Promise.reject(new Error("offline"))} />);
    await waitFor(() => expect(hookOnError).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(onError).not.toHaveBeenCalled();
  });

  it("falls back to the default after the grid unmounted, and does not throw", async () => {
    const onError = vi.fn();
    let calls = 0;
    const fetchRows = () => (++calls > 1 ? Promise.reject(new Error("offline")) : Promise.resolve({ rows: [{ id: "a", name: "A" }], totalRowCount: 1 }));
    render(<ServerGrid onError={onError} fetchRows={fetchRows} />);
    await waitFor(() => expect(calls).toBe(1));
    await act(async () => {});
    fireEvent.click(screen.getByText("hide"));
    fireEvent.click(screen.getByText("refresh"));
    await waitFor(() => expect(calls).toBe(2));
    await act(async () => {});
    expect(onError).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("falls back to the default before the grid mounted, and does not throw", async () => {
    const hookOnly = vi.fn();
    function HookOnly() {
      const server = useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows: () => Promise.reject(new Error("offline")) });
      hookOnly(server.error);
      return null;
    }
    render(<HookOnly />);
    await waitFor(() => expect(hookOnly).toHaveBeenLastCalledWith(expect.any(Error)));
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe("add-on failures reach the grid's onError", () => {
  it.each<[string, UseDataGridViewsOptions["storage"], "load" | "save", string]>([
    ["views-load-failed", { load: () => Promise.reject(new Error("offline")), save: () => {} }, "load", "Saved views could not be loaded."],
    ["views-save-failed", { load: () => ({ version: 1, defaultViewId: null, views: [] }), save: () => Promise.reject(new Error("offline")) }, "save", "Your last change could not be saved."],
  ])("%s with retry", async (code, storage, kind, message) => {
    const onError = vi.fn();
    let views!: UseDataGridViewsResult;
    function Probe() {
      views = useDataGridViews({ storage });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]} onError={onError}>
        <Probe />
      </DataGridProvider>,
    );
    if (kind === "save") {
      await waitFor(() => expect(views.loading).toBe(false));
      act(() => void views.saveView("Mine"));
    }
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code, message });
    expect(typeof onError.mock.calls[0]![0].retry).toBe("function");
    expect(views.failed).toBe(kind);
  });

  it("views keep their own onError first", async () => {
    const onError = vi.fn();
    const own = vi.fn();
    function Probe() {
      useDataGridViews({ storage: { load: () => Promise.reject(new Error("offline")), save: () => {} }, onError: own });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]} onError={onError}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(own).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(onError).not.toHaveBeenCalled();
  });

  it("aggregate-failed with retry", async () => {
    const onError = vi.fn();
    let calls = 0;
    let result!: ServerAggregateResult;
    function Probe() {
      result = useDataGridServerAggregate({ fetchAggregates: () => (++calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve({ name: "n" })), debounceMs: 0 });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]} onError={onError}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "aggregate-failed", message: "Could not load the totals." });
    act(() => onError.mock.calls[0]![0].retry());
    await waitFor(() => expect(result.status).toBe("ready"));
  });

  it("comments-load-failed through the grid adapter", async () => {
    vi.useFakeTimers();
    const reportGridError = vi.fn();
    const engine = createCommentEngine({ getOptions: () => ({ fetchComments: () => Promise.reject(new Error("offline")) }), controlled: false, initialComments: undefined, now: () => Date.now() });
    try {
      engine.attachGrid({ readOnly: () => false, saveStatus: () => undefined, open: () => true, gridLabels: () => ({}), reportError: reportGridError });
      engine.noteRowsRendered(["a"]);
      await vi.advanceTimersByTimeAsync(200);
      expect(reportGridError).toHaveBeenCalledTimes(1);
      expect(reportGridError.mock.calls[0]![0]).toMatchObject({ code: "comments-load-failed", message: "Could not load comments.", rowIds: ["a"] });
    } finally {
      engine.dispose();
      vi.useRealTimers();
    }
  });

  it("comments without their own onError run a retry that the grid's handler calls at once one microtask later", async () => {
    const retry = vi.fn();
    let callsInHandler = -1;
    const onError = (event: GridErrorEvent) => {
      event.retry?.();
      callsInHandler = retry.mock.calls.length;
    };
    const engine = createCommentEngine({ getOptions: () => ({}), controlled: false, initialComments: undefined, now: () => Date.now() });
    const attachGrid = vi.spyOn(engine, "attachGrid");
    const Mount = createCommentsMount(engine, () => ({}));
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]} onError={onError}>
        <DataGridRoot aria-label="grid">
          <Mount />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const adapter = attachGrid.mock.lastCall![0]!;
    adapter.reportError!({ code: "comments-load-failed", message: "x", error: null, retry });
    await Promise.resolve();
    await Promise.resolve();
    expect(callsInHandler).toBe(0);
    expect(retry).toHaveBeenCalledTimes(1);
    engine.dispose();
  });
});
