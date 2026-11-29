import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridStoreApi, type DataGridStoreState, type DataGridSyncProps } from "../store";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { useDataGridViews, type UseDataGridViewsResult } from "@/registry/default/blocks/data-grid-views/use-data-grid-views";
import type { DataGridViewsStorage } from "@/registry/default/blocks/data-grid-views/view-storage";
import { useDataGridServerAggregate, type ServerAggregateResult } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-server-aggregate";
import { createCommentEngine, type CommentEngine } from "@/registry/default/blocks/data-grid-comments/comment-engine";

// Without any handler, each operational failure keeps the sink it had in 2.1: UI state only, nothing logged or reported.

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

let reportError: ReturnType<typeof vi.fn>;
let consoleError: MockInstance;
let consoleWarn: MockInstance;

beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectNothingReported() {
  expect(reportError).not.toHaveBeenCalled();
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).not.toHaveBeenCalled();
}

function mountSaving(props: Partial<DataGridSyncProps<Row>>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridStoreApi();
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

describe("operational failures without handlers", () => {
  it("save-refused: a rejected onSave reverts and marks the row, and reports nothing", async () => {
    const state = mountSaving({ onSave: () => Promise.reject(new Error("down")) });
    await waitFor(() => expect(state().saveStatus.get("a")).toBe("failed"));
    expect((state().data as Row[])[0]!.name).toBe("A");
    expectNothingReported();
  });

  it("save-timeout: a save past saveTimeoutMs reverts and marks the row, and reports nothing", async () => {
    const state = mountSaving({ onSave: () => new Promise(() => {}), saveTimeoutMs: 10 });
    await waitFor(() => expect(state().saveStatus.get("a")).toBe("failed"));
    expect((state().data as Row[])[0]!.name).toBe("A");
    expectNothingReported();
  });

  it("load-failed: a rejected fetchRows shows the error state, and reports nothing", async () => {
    function Grid() {
      const server = useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows: () => Promise.reject(new Error("offline")) });
      return (
        <DataGridProvider columns={columns} {...server.providerProps}>
          <DataGridRoot aria-label="Rows" {...server.rootProps} />
        </DataGridProvider>
      );
    }
    render(<Grid />);
    await waitFor(() => expect(screen.getByText("Could not load rows.")).toBeInTheDocument());
    expectNothingReported();
  });

  it.each<[string, DataGridViewsStorage, "load" | "save"]>([
    ["views-load-failed", { load: () => Promise.reject(new Error("offline")), save: () => {} }, "load"],
    ["views-save-failed", { load: () => ({ version: 1, defaultViewId: null, views: [] }), save: () => Promise.reject(new Error("offline")) }, "save"],
  ])("%s: the views result holds the failure, and nothing is reported", async (_code, storage, kind) => {
    let views!: UseDataGridViewsResult;
    function Probe() {
      views = useDataGridViews({ storage });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]}>
        <Probe />
      </DataGridProvider>,
    );
    if (kind === "save") {
      await waitFor(() => expect(views.loading).toBe(false));
      act(() => void views.saveView("Mine"));
    }
    await waitFor(() => expect(views.failed).toBe(kind));
    expectNothingReported();
  });

  it("aggregate-failed: a rejected fetchAggregates sets status error, and reports nothing", async () => {
    let result!: ServerAggregateResult;
    function Probe() {
      result = useDataGridServerAggregate({ fetchAggregates: () => Promise.reject(new Error("offline")), debounceMs: 0 });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(result.status).toBe("error"));
    expectNothingReported();
  });

  it("comments-fetch-failed: a rejected fetchComments marks the rows failed, and reports nothing", async () => {
    vi.useFakeTimers();
    let engine: CommentEngine | null = null;
    try {
      engine = createCommentEngine({ getOptions: () => ({ fetchComments: () => Promise.reject(new Error("offline")) }), controlled: false, initialComments: undefined, now: () => Date.now() });
      engine.noteRowsRendered(["a"]);
      await vi.advanceTimersByTimeAsync(200);
      expect(engine.fetchState("a")).toBe("failed");
      expectNothingReported();
    } finally {
      engine?.dispose();
      vi.useRealTimers();
    }
  });
});
