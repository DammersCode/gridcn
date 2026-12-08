import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from "../store";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { useDataGridViews, type UseDataGridViewsResult } from "@/registry/default/blocks/data-grid-views/use-data-grid-views";
import type { DataGridViewsStorage } from "@/registry/default/blocks/data-grid-views/view-storage";
import { useDataGridServerAggregate, type ServerAggregateResult } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-server-aggregate";
import { createCommentEngine, type CommentEngine } from "@/registry/default/blocks/data-grid-comments/comment-engine";

// Without any handler, each operational failure shows in the UI and writes one development warning; a throw or a rejection of onSave goes to reportError.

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

function expectWarned(code: string) {
  expect(reportError).not.toHaveBeenCalled();
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn.mock.calls.filter(([text]) => String(text).startsWith(`[data-grid] ${code}:`))).toHaveLength(1);
}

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

describe("operational failures without handlers", () => {
  it("save-refused: a rejected onSave reverts and marks the row, and goes to reportError", async () => {
    const down = new Error("down");
    const state = mountSaving({ onSave: () => Promise.reject(down) });
    await waitFor(() => expect(state().saveStatus.get("a")).toBe("failed"));
    expect((state().data as Row[])[0]!.name).toBe("A");
    expect(reportError.mock.calls).toEqual([[down]]);
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  it("save-timeout: a save past saveTimeoutMs reverts and marks the row, and warns", async () => {
    const state = mountSaving({ onSave: () => new Promise(() => {}), saveTimeoutMs: 10 });
    await waitFor(() => expect(state().saveStatus.get("a")).toBe("failed"));
    expect((state().data as Row[])[0]!.name).toBe("A");
    await waitFor(() => expectWarned("save-timeout"));
  });

  it("load-failed: a rejected fetchRows shows the error state, and warns", async () => {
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
    await waitFor(() => expectWarned("load-failed"));
  });

  it.each<[string, DataGridViewsStorage, "load" | "save"]>([
    ["views-load-failed", { load: () => Promise.reject(new Error("offline")), save: () => {} }, "load"],
    ["views-save-failed", { load: () => ({ version: 1, defaultViewId: null, views: [] }), save: () => Promise.reject(new Error("offline")) }, "save"],
  ])("%s: the views result holds the failure, and warns", async (code, storage, kind) => {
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
    await waitFor(() => expectWarned(code));
  });

  it("aggregate-failed: a rejected fetchAggregates sets status error, and warns", async () => {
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
    await waitFor(() => expectWarned("aggregate-failed"));
  });

  it("comments-load-failed: a rejected fetchComments marks the rows failed, and reports nothing", async () => {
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
