import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider, type AnyColumnDef, type ColumnDef, type FetchFilterValues, type FilterNode } from "@/registry/default/blocks/data-grid/data-grid";
import { MAX_SET_FILTER_ENTRIES } from "./apply-set-filter";
import { mergeKnownValues, sanitizeServerValues, useServerFilterValues } from "./server-filter-values";
import { ToolbarLabelsContext } from "./toolbar-labels";

type Row = { id: string; city: string };

const city: ColumnDef<Row, unknown> = { id: "city", header: "City", accessorKey: "city" };
const select: ColumnDef<Row, unknown> = { id: "city", header: "City", accessorKey: "city", type: "select", options: { choices: [{ value: "a", label: "A" }] } };
const idColumn: ColumnDef<Row, unknown> = { id: "id", header: "ID", accessorKey: "id" };
const data: Row[] = [{ id: "1", city: "Berlin" }];

afterEach(cleanup);

function setup(fetchFilterValues: FetchFilterValues | undefined, column: ColumnDef<Row, unknown> = city, filterState: FilterNode[] = []) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataGridProvider data={data} columns={[idColumn, column]} getRowId={(row: Row) => row.id} fetchFilterValues={fetchFilterValues} defaultFilterState={filterState}>
      {children}
    </DataGridProvider>
  );
  return renderHook(({ search }) => useServerFilterValues(column as AnyColumnDef, search), { wrapper, initialProps: { search: "" } });
}

describe("sanitizeServerValues", () => {
  it("keeps string labels once per lowercase key and drops everything else", () => {
    const result = sanitizeServerValues({ values: [{ value: "Berlin", count: 3 }, { value: "BERLIN" }, { value: 7 }, null, { value: "Rome", count: -1 }, { value: "" }] });
    expect(result?.options.map((o) => [o.key, o.text, o.count])).toEqual([["berlin", "Berlin", 3], ["rome", "Rome", undefined], ["", "", undefined]]);
  });

  it("keeps the value as the filter text and the label as the shown text", () => {
    const result = sanitizeServerValues({ values: [{ value: "DE", label: "Germany", count: 2 }, { value: "FR" }, { value: "de", label: "dup" }, { label: "only label" }, { value: 3, label: "x" }] });
    expect(result?.options.map((o) => [o.key, o.text, o.label])).toEqual([["de", "DE", "Germany"], ["fr", "FR", "FR"]]);
  });

  it("cuts a label at the length bound and ignores a non-string label", () => {
    const result = sanitizeServerValues({ values: [{ value: "a", label: "x".repeat(5000) }, { value: "b", label: 5 }] });
    expect(result?.options[0]?.label).toHaveLength(1000);
    expect(result?.options[1]?.label).toBe("b");
  });

  it("caps the list and flags it", () => {
    const values = Array.from({ length: MAX_SET_FILTER_ENTRIES + 5 }, (_, i) => ({ value: `v${i}` }));
    const result = sanitizeServerValues({ values });
    expect(result?.options).toHaveLength(MAX_SET_FILTER_ENTRIES);
    expect(result?.capped).toBe(true);
  });

  it("flags the list only for truncated: true", () => {
    expect([true, "true", 1].map((truncated) => sanitizeServerValues({ values: [], truncated })?.capped)).toEqual([true, false, false]);
  });

  it("returns null for a response without a values array", () => {
    expect(sanitizeServerValues(null)).toBeNull();
    expect(sanitizeServerValues({ values: "x" })).toBeNull();
  });
});

describe("useServerFilterValues", () => {
  it("returns null without a provider", () => {
    expect(setup(undefined).result.current).toBeNull();
  });

  it("returns null and never calls the provider for a choices column", () => {
    const fetchFilterValues = vi.fn();
    expect(setup(fetchFilterValues, select).result.current).toBeNull();
    expect(fetchFilterValues).not.toHaveBeenCalled();
  });

  it("loads the list and passes the search through raw", async () => {
    const fetchFilterValues = vi.fn<FetchFilterValues>(async () => ({ values: [{ value: "Berlin", count: 2 }] }));
    const { result, rerender } = setup(fetchFilterValues);
    expect(result.current?.status).toBe("loading");
    await waitFor(() => expect(result.current?.status).toBe("ready"));
    expect(result.current?.options[0]).toMatchObject({ key: "berlin", label: "Berlin", text: "Berlin", count: 2 });
    rerender({ search: "<b>'; DROP" });
    await waitFor(() => expect(fetchFilterValues).toHaveBeenCalledTimes(2));
    expect(fetchFilterValues.mock.calls[1]![0]).toMatchObject({ columnId: "city", query: "<b>'; DROP" });
  });

  it("sends the open filters without the column's own set entry", async () => {
    const other: FilterNode = { columnId: "id", operator: "equals", value: "1" };
    const own: FilterNode = { columnId: "city", operator: "isAnyOf", value: ["Berlin"] };
    const fetchFilterValues = vi.fn<FetchFilterValues>(async () => ({ values: [] }));
    setup(fetchFilterValues, city, [other, own]);
    await waitFor(() => expect(fetchFilterValues).toHaveBeenCalled());
    expect(fetchFilterValues.mock.calls[0]![0].filters).toEqual([expect.objectContaining(other)]);
  });

  it("sends the grid's quick search, search mode, and filter join", async () => {
    const fetchFilterValues = vi.fn<FetchFilterValues>(async () => ({ values: [] }));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={data} columns={[idColumn, city]} getRowId={(row: Row) => row.id} fetchFilterValues={fetchFilterValues} defaultSearchText="ber" searchMode="highlight" defaultFilterJoin="or" defaultFilterState={[{ columnId: "id", operator: "equals", value: "1" }]}>
        {children}
      </DataGridProvider>
    );
    renderHook(() => useServerFilterValues(city as AnyColumnDef, ""), { wrapper });
    await waitFor(() => expect(fetchFilterValues).toHaveBeenCalled());
    expect(fetchFilterValues.mock.calls[0]![0]).toMatchObject({ columnId: "city", query: "", filters: [], filterJoin: "or", searchText: "ber", searchMode: "highlight" });
  });

  it("flags the list as cut when the answer says truncated", async () => {
    const { result } = setup(async () => ({ values: [{ value: "Berlin" }], truncated: true }));
    await waitFor(() => expect(result.current?.status).toBe("ready"));
    expect(result.current?.capped).toBe(true);
  });

  it("aborts the request on a new search and on unmount, and ignores the aborted result", async () => {
    const signals: AbortSignal[] = [];
    const resolvers: ((v: { values: { value: string }[] }) => void)[] = [];
    const fetchFilterValues: FetchFilterValues = ({ signal }) => {
      signals.push(signal);
      return new Promise((resolve) => resolvers.push(resolve));
    };
    const { result, rerender, unmount } = setup(fetchFilterValues);
    await act(async () => {});
    rerender({ search: "b" });
    await act(async () => {});
    expect(signals[0]!.aborted).toBe(true);
    await act(async () => resolvers[0]!({ values: [{ value: "Stale" }] }));
    expect(result.current?.options).toEqual([]);
    await act(async () => resolvers[1]!({ values: [{ value: "Fresh" }] }));
    expect(result.current?.options.map((o) => o.text)).toEqual(["Fresh"]);
    rerender({ search: "bb" });
    await act(async () => {});
    unmount();
    expect(signals[2]!.aborted).toBe(true);
  });

  it("keeps the previous list while a new search loads", async () => {
    let resolveSecond: (v: { values: { value: string }[] }) => void = () => {};
    const fetchFilterValues = vi
      .fn<FetchFilterValues>()
      .mockResolvedValueOnce({ values: [{ value: "Berlin" }] })
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));
    const { result, rerender } = setup(fetchFilterValues);
    await waitFor(() => expect(result.current?.status).toBe("ready"));
    rerender({ search: "r" });
    expect(result.current?.status).toBe("loading");
    expect(result.current?.options).toHaveLength(1);
    await act(async () => {});
    await act(async () => resolveSecond({ values: [] }));
    expect(result.current?.options).toEqual([]);
  });

  it("reports a rejection, a throw and a malformed response as an error", async () => {
    for (const impl of [() => Promise.reject(new Error("x")), () => { throw new Error("y"); }, () => Promise.resolve({ values: 3 })]) {
      const { result, unmount } = setup(impl as unknown as FetchFilterValues);
      await waitFor(() => expect(result.current?.status).toBe("error"));
      unmount();
    }
  });
});

describe("a failed fetchFilterValues and the grid's onError", () => {
  function setupWith(onError: ((event: unknown) => void) | undefined, fetchFilterValues: FetchFilterValues) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={data} columns={[idColumn, city]} getRowId={(row: Row) => row.id} fetchFilterValues={fetchFilterValues} onError={onError}>
        {children}
      </DataGridProvider>
    );
    return renderHook(() => useServerFilterValues(city as AnyColumnDef, ""), { wrapper });
  }

  it("without onError shows the error line and writes one development warning", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = vi.spyOn(console, "error");
    const warn = vi.spyOn(console, "warn");
    const { result } = setupWith(undefined, () => Promise.reject(new Error("offline")));
    await waitFor(() => expect(result.current?.status).toBe("error"));
    expect(reportError).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter(([text]) => String(text).startsWith("[data-grid] filter-values-load-failed:"))).toHaveLength(1);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ["a rejection", () => Promise.reject(new Error("offline"))],
    ["an answer in another shape", () => Promise.resolve({ values: 3 })],
  ])("sends %s once as filter-values-load-failed with the label text and the column", async (_label, impl) => {
    const onError = vi.fn();
    const { result } = setupWith(onError, impl as unknown as FetchFilterValues);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "filter-values-load-failed", message: "Could not load values.", columnId: "city" });
    expect(result.current?.status).toBe("error");
  });

  it("takes the message from the local toolbar labels", async () => {
    const onError = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={data} columns={[idColumn, city]} getRowId={(row: Row) => row.id} fetchFilterValues={() => Promise.reject(new Error("offline"))} onError={onError}>
        <ToolbarLabelsContext value={{ headerFilterError: "Werte fehlen." }}>{children}</ToolbarLabelsContext>
      </DataGridProvider>
    );
    renderHook(() => useServerFilterValues(city as AnyColumnDef, ""), { wrapper });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ message: "Werte fehlen." });
  });
});

describe("mergeKnownValues", () => {
  const option = (key: string) => ({ key, text: key, label: key });

  it("keeps the newest MAX_SET_FILTER_ENTRIES entries across searches", () => {
    let known = new Map<string, string>();
    for (let page = 0; page < 3; page++) {
      known = mergeKnownValues(known, Array.from({ length: MAX_SET_FILTER_ENTRIES }, (_, i) => option(`p${page}-${i}`)));
    }
    expect(known.size).toBe(MAX_SET_FILTER_ENTRIES);
    expect(known.has("p2-0")).toBe(true);
    expect(known.has("p0-0")).toBe(false);
  });

  it("never evicts a pinned value or a value of the current answer", () => {
    const first = [option("x1"), ...Array.from({ length: MAX_SET_FILTER_ENTRIES - 1 }, (_, i) => option(`a${i}`))];
    const second = Array.from({ length: MAX_SET_FILTER_ENTRIES }, (_, i) => option(`b${i}`));
    const known = mergeKnownValues(mergeKnownValues(new Map(), first), second, new Map([["x1", true]]));
    expect(known.has("x1")).toBe(true);
    expect(second.every((o) => known.has(o.key))).toBe(true);
    expect(mergeKnownValues(mergeKnownValues(new Map(), first), second).has("x1")).toBe(false);
  });

  it("keeps the first-seen order when a value comes back", () => {
    const known = mergeKnownValues(new Map([["a", "a"], ["b", "b"]]), [option("a")]);
    expect([...known.keys()]).toEqual(["a", "b"]);
  });
});
