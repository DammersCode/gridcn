import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type AnyColumnDef, type ColumnDef, type GridErrorEvent } from "../data-grid";
import { useDataGridRawStore, type DataGridSyncProps } from "../store";
import { createDataGridStore } from "../store/create-store";
import { getInternalActions } from "../store/internal-actions";
import { textCellType } from "../cell-types/text";
import { pasteText } from "../clipboard/use-grid-clipboard";
import type { SaveAck } from "../store/write-ack";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { useDataGridViews } from "@/registry/default/blocks/data-grid-views/use-data-grid-views";
import { useDataGridServerAggregate } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-server-aggregate";
import { serverAggregateRow } from "@/registry/default/blocks/data-grid-pinned-rows/pinned-row-source";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-pinned-rows";
import { useDataGridComments } from "@/registry/default/blocks/data-grid-comments/use-data-grid-comments";
import { FETCH_DEBOUNCE_MS } from "@/registry/default/blocks/data-grid-comments/comment-fetch";
import { useServerFilterValues } from "@/registry/default/blocks/data-grid-toolbar/server-filter-values";
import { drain } from "./drain.test-helper";

// Every code against every handler setup: no handler writes one development warning (a throw or a rejection of
// onSave goes to reportError instead), the grid's onError alone gets one event, and the callback of the operation wins.

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows = (): Row[] => [{ id: "a", name: "A" }];
const offline = () => Promise.reject(new Error("offline"));
const settle = () => drain();

type Handlers = { onError?: ((event: GridErrorEvent) => void) | undefined; own?: ((...args: unknown[]) => void) | undefined };
type Case = { code: string; own: boolean; defaultWarn?: string; reports?: string; run: (handlers: Handlers) => Promise<void> };

function Shell({ onError, plugins, children, props }: { onError?: Handlers["onError"]; plugins?: DataGridSyncProps<Row>["plugins"]; children?: React.ReactNode; props?: Partial<DataGridSyncProps<Row>> }) {
  return (
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={rows()} onError={onError} plugins={plugins} {...props}>
      <DataGridRoot aria-label="Rows">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
      {children}
    </DataGridProvider>
  );
}

async function editAndSettle(props: Partial<DataGridSyncProps<Row>>, onError: Handlers["onError"], rounds = 8) {
  let commit!: () => void;
  function Edit() {
    const store = useDataGridRawStore();
    commit = () => store.getState().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X");
    return null;
  }
  vi.useFakeTimers();
  try {
    render(
      <Shell onError={onError} props={props}>
        <Edit />
      </Shell>,
    );
    act(() => commit());
    await act(() => vi.advanceTimersByTimeAsync(rounds * 5 + 40));
  } finally {
    vi.useRealTimers();
  }
}

const refusingMerges = () => {
  let version = 1;
  return () => (++version > 20 ? Promise.resolve<SaveAck<Row>>(undefined) : Promise.resolve<SaveAck<Row>>({ rejected: [{ rowId: "a", current: { id: "a", name: `server ${version}` } }] }));
};

const cases: Case[] = [
  {
    code: "load-failed",
    own: true,
    run: async ({ onError, own }) => {
      function Grid() {
        const server = useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows: offline, onError: own });
        return (
          <DataGridProvider columns={columns} onError={onError} {...server.providerProps}>
            <DataGridRoot aria-label="Rows" {...server.rootProps} />
          </DataGridProvider>
        );
      }
      render(<Grid />);
      await waitFor(() => expect(screen.getByText("Could not load rows.")).toBeInTheDocument());
      await settle();
    },
  },
  { code: "save-refused (rejection)", own: true, reports: "Error: offline", run: ({ onError, own }) => editAndSettle({ onSave: offline, onSaveRejected: own }, onError) },
  {
    code: "save-refused (throw)",
    own: true,
    reports: "Error: thrown",
    run: ({ onError, own }) =>
      editAndSettle(
        {
          onSave: () => {
            throw new Error("thrown");
          },
          onSaveRejected: own,
        },
        onError,
      ),
  },
  { code: "save-refused (answer)", own: true, run: ({ onError, own }) => editAndSettle({ onSave: () => Promise.resolve<SaveAck<Row>>({ rejected: [{ rowId: "a" }] }), onSaveRejected: own }, onError) },
  { code: "save-timeout", own: true, run: ({ onError, own }) => editAndSettle({ onSave: () => new Promise(() => {}), saveTimeoutMs: 10, onSaveRejected: own }, onError) },
  {
    code: "save-conflict-limit",
    own: true,
    defaultWarn: "refused the merged row 3 times",
    run: ({ onError, own }) => editAndSettle({ onSave: refusingMerges(), resolveSaveConflict: () => "mine", onSaveRejected: own }, onError, 16),
  },
  ...(["load", "save"] as const).map(
    (kind): Case => ({
      code: `views-${kind}-failed`,
      own: true,
      run: async ({ onError, own }) => {
        let saveView: (() => void) | null = null;
        function Views() {
          const views = useDataGridViews({ storage: kind === "load" ? { load: offline, save: () => {} } : { load: () => ({ version: 1, defaultViewId: null, views: [] }), save: offline }, onError: own });
          saveView = views.loading ? null : () => void views.saveView("Mine");
          return null;
        }
        render(
          <Shell onError={onError}>
            <Views />
          </Shell>,
        );
        if (kind === "save") {
          await waitFor(() => expect(saveView).not.toBeNull());
          act(() => saveView!());
        }
        await settle();
      },
    }),
  ),
  {
    code: "comments-load-failed",
    own: true,
    run: async ({ onError, own }) => {
      function Grid() {
        const comments = useDataGridComments({ fetchComments: offline, onCommentFetchError: own });
        return <Shell onError={onError} plugins={[comments.plugin]} />;
      }
      vi.useFakeTimers();
      try {
        render(<Grid />);
        await act(() => vi.advanceTimersByTimeAsync(FETCH_DEBOUNCE_MS));
      } finally {
        vi.useRealTimers();
      }
    },
  },
  {
    code: "comments-load-failed (onError)",
    own: true,
    run: async ({ onError, own }) => {
      function Grid() {
        const comments = useDataGridComments({ fetchComments: offline, onError: own });
        return <Shell onError={onError} plugins={[comments.plugin]} />;
      }
      vi.useFakeTimers();
      try {
        render(<Grid />);
        await act(() => vi.advanceTimersByTimeAsync(FETCH_DEBOUNCE_MS));
      } finally {
        vi.useRealTimers();
      }
    },
  },
  {
    code: "aggregate-failed",
    own: true,
    run: async ({ onError, own }) => {
      function Aggregate() {
        useDataGridServerAggregate({ fetchAggregates: offline, debounceMs: 0, onError: own });
        return null;
      }
      render(
        <Shell onError={onError}>
          <Aggregate />
        </Shell>,
      );
      await settle();
    },
  },
  {
    code: "aggregate-failed (serverAggregateRow)",
    own: true,
    run: async ({ onError, own }) => {
      const source = serverAggregateRow({ fetchAggregates: offline, debounceMs: 0, onError: own });
      function Grid() {
        const { plugin } = useDataGridPinnedRows({ bottomRows: [source] });
        return <Shell onError={onError} plugins={[plugin]} />;
      }
      render(<Grid />);
      await settle();
    },
  },
  {
    code: "filter-values-load-failed",
    own: true,
    run: async ({ onError, own }) => {
      function Values() {
        useServerFilterValues(columns[0] as AnyColumnDef, "", undefined, true, own);
        return null;
      }
      render(
        <Shell onError={onError} props={{ fetchFilterValues: offline }}>
          <Values />
        </Shell>,
      );
      await settle();
    },
  },
  {
    code: "column-action-failed",
    own: false,
    run: async ({ onError }) => {
      const store = createDataGridStore({ data: rows(), columns: [{ id: "name", header: "Name", accessorKey: "name" }], columnActions: { rename: offline }, getRowId: (row: unknown) => (row as Row).id, onError });
      getInternalActions(store)._renameColumn("name", "Title");
      await settle();
    },
  },
  {
    code: "paste-resolve-failed",
    own: false,
    defaultWarn: "resolveTexts rejected",
    run: async ({ onError }) => {
      const codes = { ...textCellType, resolveTexts: offline };
      const store = createDataGridStore({ data: rows(), columns: [{ id: "name", header: "Name", accessorKey: "name", type: "codes" }], cellTypes: { codes }, getRowId: (row: unknown) => (row as Row).id, onError });
      store.getState().actions.selectCellAt({ col: 0, row: 0 });
      pasteText(store.getState(), store.getState().actions, "x", undefined, store);
      await settle();
    },
  },
];

let reportError: ReturnType<typeof vi.fn>;
let consoleError: MockInstance;
let consoleWarn: MockInstance;
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const codeOf = (label: string) => label.split(" ")[0]!;
const warnedWith = (text: string) => consoleWarn.mock.calls.some((call) => String(call[0]).includes(text));

describe.each(cases)("$code", ({ code, own, defaultWarn = `[data-grid] ${codeOf(code)}:`, reports, run }) => {
  const reported = () => reportError.mock.calls.map((call) => String(call[0]));

  it("without handlers writes one development warning, or reports the throw of the app", async () => {
    await run({});
    expect(reported()).toEqual(reports ? [reports] : []);
    expect(consoleError).not.toHaveBeenCalled();
    expect(warnedWith(defaultWarn)).toBe(!reports);
  });

  it("without handlers in a production build writes no warning", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await run({});
    expect(reported()).toEqual(reports ? [reports] : []);
    expect(warnedWith(defaultWarn)).toBe(false);
  });

  it("with the grid's onError alone sends exactly one event and no warning", async () => {
    const onError = vi.fn();
    await run({ onError });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: codeOf(code) });
    expect(typeof onError.mock.calls[0]![0].message).toBe("string");
    expect(onError.mock.calls[0]![0].message).not.toBe(codeOf(code));
    expect(warnedWith(defaultWarn)).toBe(false);
    expect(reportError).not.toHaveBeenCalled();
  });

  it.runIf(own)("with the callback of the operation sends nothing to the grid's onError", async () => {
    const onError = vi.fn();
    const ownCallback = vi.fn();
    await run({ onError, own: ownCallback });
    expect(ownCallback).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("sends a throw and a rejection of the grid's onError to reportError", async () => {
    await run({
      onError: () => {
        throw new Error("toast failed");
      },
    });
    cleanup();
    await run({ onError: () => Promise.reject(new Error("toast rejected")) });
    await settle();
    expect(reportError.mock.calls.map((call) => String(call[0]))).toEqual(["Error: toast failed", "Error: toast rejected"]);
  });
});

describe("a stored retry", () => {
  it("does nothing after a later load succeeded", async () => {
    let calls = 0;
    let refresh!: () => void;
    const onError = vi.fn();
    function Grid() {
      const server = useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows: () => (++calls === 1 ? offline() : Promise.resolve({ rows: rows(), totalRowCount: 1 })) });
      refresh = server.refresh;
      return (
        <DataGridProvider columns={columns} onError={onError} {...server.providerProps}>
          <DataGridRoot aria-label="Rows" {...server.rootProps} />
        </DataGridProvider>
      );
    }
    render(<Grid />);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    const stored = (onError.mock.calls[0]![0] as GridErrorEvent).retry!;
    act(() => refresh());
    await waitFor(() => expect(calls).toBe(2));
    await settle();
    act(() => stored());
    await settle();
    expect(calls).toBe(2);
  });
});
