import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows, type ServerRowsPageRequest } from "./use-data-grid-server-rows";

type Row = { id: string };
const fetchRows = async ({ start, end }: ServerRowsPageRequest) => ({ rows: Array.from({ length: end - start }, (_, i) => ({ id: `r${start + i}` })), totalRowCount: 100 });
const failure = new Error("app callback failed");
const fail = () => {
  throw failure;
};

afterEach(() => vi.unstubAllGlobals());

describe("useDataGridServerRows sends a throw of its change callbacks to reportError", () => {
  it("onPageChange and onPageSizeChange: the pager still moves and resets the page", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const hook = renderHook(() => useDataGridServerRows<Row>({ fetchRows, defaultPageSize: 10, pageSizeOptions: [10, 20], onPageChange: fail, onPageSizeChange: fail }));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => hook.result.current.pager.onPageChange(2));
    expect(hook.result.current.pager.page).toBe(2);
    act(() => hook.result.current.pager.onPageSizeChange(20));
    expect(hook.result.current.pager.pageSize).toBe(20);
    expect(hook.result.current.pager.page).toBe(1);
    expect(reportError).toHaveBeenCalledWith(failure);
  });

  it("onPageChange in the layout effect of a spec change from outside keeps the grid mounted", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const a: ServerSpec = { sorts: [], filters: [], searchText: "a" };
    const b: ServerSpec = { sorts: [], filters: [], searchText: "b" };
    const hook = renderHook(({ spec }) => useDataGridServerRows<Row>({ fetchRows, defaultPageSize: 10, spec, onSpecChange: () => {}, defaultPage: 3, onPageChange: fail }), { initialProps: { spec: a } });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    hook.rerender({ spec: b });
    await waitFor(() => expect(hook.result.current.pager.page).toBe(1));
    expect(reportError).toHaveBeenCalledWith(failure);
  });

  it("onSpecChange: the spec still changes", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const hook = renderHook(() => useDataGridServerRows<Row>({ fetchRows, defaultPageSize: 10, onSpecChange: fail }));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => (hook.result.current.providerProps as { onSearchTextChange: (text: string) => void }).onSearchTextChange("x"));
    expect(hook.result.current.spec.searchText).toBe("x");
    expect(reportError).toHaveBeenCalledWith(failure);
  });
});
