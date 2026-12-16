import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider, type ColumnDef, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "./use-data-grid-server-rows";
import { useDataGridViews, type UseDataGridViewsResult } from "@/registry/default/blocks/data-grid-views/use-data-grid-views";
import { useDataGridServerAggregate, type ServerAggregateResult } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-server-aggregate";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const offline = new Error("offline");

afterEach(cleanup);

/** An add-on `onError` that records each event and retries the first one at once. */
function retryingOnce() {
  const events: GridErrorEvent[] = [];
  const onError = (event: GridErrorEvent) => {
    events.push(event);
    if (events.length === 1) event.retry?.();
  };
  return { events, onError };
}

describe("an add-on onError receives a GridErrorEvent with the grid's code and retry", () => {
  it("useDataGridServerRows: load-failed, and a retry from onError loads again", async () => {
    const { events, onError } = retryingOnce();
    let calls = 0;
    const fetchRows = () => (++calls === 1 ? Promise.reject(offline) : Promise.resolve({ rows: [{ id: "a", name: "A" }], totalRowCount: 1 }));
    const { result } = renderHook(() => useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows, onError }));
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ code: "load-failed", message: "Could not load rows.", error: offline });
  });

  it("useDataGridViews: views-load-failed, and a retry from onError loads again", async () => {
    const { events, onError } = retryingOnce();
    let loads = 0;
    const storage = { load: () => (++loads === 1 ? Promise.reject(offline) : Promise.resolve({ version: 1 as const, defaultViewId: null, views: [] })), save: () => {} };
    let views!: UseDataGridViewsResult;
    function Probe() {
      views = useDataGridViews({ storage, onError });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(loads).toBe(2));
    await waitFor(() => expect(views.failed).toBeNull());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ code: "views-load-failed", message: "Saved views could not be loaded.", error: offline });
  });

  it("useDataGridServerAggregate: aggregate-failed, and a retry from onError requests again", async () => {
    const { events, onError } = retryingOnce();
    let calls = 0;
    let result!: ServerAggregateResult;
    function Probe() {
      result = useDataGridServerAggregate({ fetchAggregates: () => (++calls === 1 ? Promise.reject(offline) : Promise.resolve({ name: "n" })), debounceMs: 0, onError });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(result.status).toBe("ready"));
    expect(calls).toBe(2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ code: "aggregate-failed", message: "Could not load the totals.", error: offline });
  });

  it("useDataGridServerAggregate: a stale event retry does nothing after a later request", async () => {
    const events: GridErrorEvent[] = [];
    let calls = 0;
    let result!: ServerAggregateResult;
    function Probe() {
      result = useDataGridServerAggregate({ fetchAggregates: () => (++calls === 1 ? Promise.reject(offline) : Promise.resolve({ name: "n" })), debounceMs: 0, onError: (event) => void events.push(event) });
      return null;
    }
    render(
      <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[]}>
        <Probe />
      </DataGridProvider>,
    );
    await waitFor(() => expect(events).toHaveLength(1));
    act(() => result.retry());
    await waitFor(() => expect(result.status).toBe("ready"));
    act(() => events[0]!.retry!());
    await act(async () => {});
    expect(calls).toBe(2);
    expect(result.status).toBe("ready");
  });

  it("a shared handler typed for the grid's onError fits every add-on", async () => {
    const shared = vi.fn((event: GridErrorEvent) => void event.message);
    renderHook(() => useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows: () => Promise.reject(offline), onError: shared }));
    await waitFor(() => expect(shared).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(shared.mock.calls[0]![0].code).toBe("load-failed");
  });
});
