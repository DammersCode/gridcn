import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef, type GridErrorEvent, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { ServerRowsRequest } from "./read-answer";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

type Row = { id: string; region: string };
const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, region: i < 20 ? "east" : "west" }));
const columns: ColumnDef<Row, unknown>[] = [{ id: "region", header: "Region", accessorKey: "region" }];

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});
afterEach(cleanup);

// Fails the first request, then answers flat rows or the two region groups.
function failingOnce() {
  let calls = 0;
  const fetchRows = vi.fn(async ({ start, end, childKind }: ServerRowsRequest<never>) => {
    if (++calls === 1) throw new Error("offline");
    if (childKind === "groups") return { groups: [{ key: "east", childCount: 20, totalRowCount: 20 }, { key: "west", childCount: 10, totalRowCount: 10 }].slice(start, end), groupCount: 2, totalRowCount: 30 };
    return { rows: rows.slice(start, end), totalRowCount: rows.length };
  });
  return fetchRows;
}

function Grid({ mode, defaultSpec, fetchRows, onError }: { mode?: "scroll"; defaultSpec?: Partial<ServerSpec>; fetchRows: ReturnType<typeof failingOnce>; onError: (event: GridErrorEvent) => void }) {
  // One harness for both modes; the overloads take one mode each.
  const server = useDataGridServerRows<Row>({ ...(mode ? { mode, blockSize: 10, loadDelayMs: 0 } : {}), fetchRows, defaultSpec } as never);
  return (
    <DataGridProvider {...server.providerProps} columns={columns} onError={onError}>
      <DataGridRoot aria-label="Rows" {...server.rootProps}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

describe("load-failed in every engine of useDataGridServerRows", () => {
  it.each([
    ["pages", {}],
    ["scroll", { mode: "scroll" as const }],
    ["scroll with groups", { mode: "scroll" as const, defaultSpec: { groupBy: ["region"] } }],
    ["pages with groups", { defaultSpec: { groupBy: ["region"] } }],
  ])("%s sends one event, and a retry from onError loads again", async (_label, props) => {
    const fetchRows = failingOnce();
    const events: GridErrorEvent[] = [];
    const onError = vi.fn((event: GridErrorEvent) => {
      events.push(event);
      event.retry?.();
    });
    render(<Grid {...props} fetchRows={fetchRows} onError={onError} />);
    await waitFor(() => expect(events.length).toBeGreaterThanOrEqual(1));
    await waitFor(() => expect(fetchRows.mock.calls.length).toBeGreaterThanOrEqual(2));
    await act(async () => {});
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ code: "load-failed" });
    await waitFor(() => expect(document.body.textContent).not.toContain("Could not load rows."));
  });

  it.each([
    ["pages with groups", { defaultSpec: { groupBy: ["region"] } }],
    ["scroll with groups", { mode: "scroll" as const, defaultSpec: { groupBy: ["region"] } }],
  ])("%s turns a rejection without a reason into an Error", async (_label, props) => {
    const onError = vi.fn();
    // A rejection with undefined is what an aborted fetch wrapper or a bare Promise.reject() gives.
    // oxlint-disable-next-line prefer-promise-reject-errors -- the test covers a rejection without an Error
    const fetchRows = vi.fn(() => Promise.reject(undefined)) as unknown as ReturnType<typeof failingOnce>;
    render(<Grid {...props} fetchRows={fetchRows} onError={onError} />);
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onError.mock.calls[0]![0].error).toBeInstanceOf(Error);
  });
});

describe("refreshAfterSave as a function", () => {
  it("sends its throw to reportError, and the save stays", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const failure = new Error("policy failed");
    let commit!: () => void;
    let loaded = () => 0;
    function Edit() {
      const store = useDataGridStoreApi();
      commit = () => store.getState().actions.commitCellValue({ rowId: "r0", columnId: "region" }, "north");
      loaded = () => store.getState().data.length;
      return null;
    }
    function Saving() {
      const server = useDataGridServerRows<Row>({
        fetchRows: async () => ({ rows, totalRowCount: rows.length }),
        onSave: async () => {},
        refreshAfterSave: () => {
          throw failure;
        },
      });
      return (
        <DataGridProvider {...server.providerProps} columns={columns}>
          <DataGridRoot aria-label="Rows" {...server.rootProps} />
          <Edit />
        </DataGridProvider>
      );
    }
    render(<Saving />);
    await waitFor(() => expect(loaded()).toBeGreaterThan(0));
    act(() => commit());
    await waitFor(() => expect(reportError).toHaveBeenCalledWith(failure));
    vi.unstubAllGlobals();
  });
});
