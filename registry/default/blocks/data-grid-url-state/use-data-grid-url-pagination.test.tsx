import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NuqsTestingAdapter, type UrlUpdateEvent } from "nuqs/adapters/testing";
import { useDataGridUrlPagination, type UseDataGridUrlPaginationOptions, type UseDataGridUrlPaginationResult } from "./use-data-grid-url-pagination";
import { DataGridProvider, defineColumns, useDataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DataGridUrlState } from "./data-grid-url-state";

afterEach(cleanup);

/** Exposes the hook's return value to the test via a callback, since it can only be called inside a component. */
function HookProbe(props: { options?: UseDataGridUrlPaginationOptions; onResult: (result: UseDataGridUrlPaginationResult) => void }) {
  const result = useDataGridUrlPagination(props.options);
  props.onResult(result);
  return null;
}

function renderHook(options: {
  searchParams?: string;
  hookOptions?: UseDataGridUrlPaginationOptions;
  onUrlUpdate?: (event: UrlUpdateEvent) => void;
}) {
  let latest: UseDataGridUrlPaginationResult | undefined;
  const utils = render(
    <NuqsTestingAdapter searchParams={options.searchParams} onUrlUpdate={options.onUrlUpdate}>
      <HookProbe options={options.hookOptions} onResult={(r) => (latest = r)} />
    </NuqsTestingAdapter>,
  );
  return { ...utils, getResult: () => latest! };
}

describe("useDataGridUrlPagination: reading from the URL", () => {
  it("defaults to page 1 and the default pageSize when no params are present", () => {
    const { getResult } = renderHook({});
    expect(getResult().page).toBe(1);
    expect(getResult().pageSize).toBe(10);
  });

  it("defaults the pageSize to the first of pageSizeOptions", () => {
    expect(renderHook({ hookOptions: { pageSizeOptions: [20, 40] } }).getResult().pageSize).toBe(20);
  });

  it("opens on the page given by a deep-linked URL", () => {
    const { getResult } = renderHook({ searchParams: "?page=3" });
    expect(getResult().page).toBe(3);
  });

  it("reads a non-default pageSize from the URL", () => {
    const { getResult } = renderHook({ searchParams: "?pageSize=50" });
    expect(getResult().pageSize).toBe(50);
  });

  it("clamps a negative/fractional page from the URL to 1", () => {
    expect(renderHook({ searchParams: "?page=-5" }).getResult().page).toBe(1);
    cleanup();
    expect(renderHook({ searchParams: "?page=2.5" }).getResult().page).toBe(1);
  });

  it("clamps a pageSize outside pageSizeOptions back to the default", () => {
    const { getResult } = renderHook({ searchParams: "?pageSize=999", hookOptions: { pageSizeOptions: [10, 25, 50] } });
    expect(getResult().pageSize).toBe(10);
  });

  it("namespaces URL keys with the prefix option", () => {
    const { getResult } = renderHook({ hookOptions: { prefix: "orders" }, searchParams: "?page=2&orders_page=5" });
    expect(getResult().page).toBe(5);
  });

  it("honors a custom defaultPageSize", () => {
    const { getResult } = renderHook({ hookOptions: { defaultPageSize: 100 } });
    expect(getResult().pageSize).toBe(100);
  });

  it("exposes the resolved pageSizeOptions so the bar's select matches the URL allow-list", () => {
    expect(renderHook({}).getResult().pageSizeOptions).toEqual([10, 25, 50, 100]);
    cleanup();
    expect(renderHook({ hookOptions: { pageSizeOptions: [5, 15] } }).getResult().pageSizeOptions).toEqual([5, 15]);
  });

  it("passes an out-of-range page through for the pager to clamp", () => {
    expect(renderHook({ searchParams: "?page=999" }).getResult().page).toBe(999);
  });

  it("does not touch the URL on mount", async () => {
    const onUrlUpdate = vi.fn();
    renderHook({ searchParams: "?page=999", onUrlUpdate });
    await act(async () => {});
    expect(onUrlUpdate).not.toHaveBeenCalled();
  });
});

describe("useDataGridUrlPagination: writing to the URL", () => {
  it("onPageChange updates the URL via replace", async () => {
    const onUrlUpdate = vi.fn();
    const { getResult } = renderHook({ onUrlUpdate });
    await act(async () => {
      getResult().onPageChange(3);
    });
    await vi.waitFor(() => {
      const last = onUrlUpdate.mock.calls.at(-1)?.[0] as UrlUpdateEvent | undefined;
      expect(last?.searchParams.get("page")).toBe("3");
      expect(last?.options.history).toBe("replace");
    });
  });

  it("onPageChange back to page 1 omits the param entirely", async () => {
    const onUrlUpdate = vi.fn();
    const { getResult } = renderHook({ searchParams: "?page=3", onUrlUpdate });
    await act(async () => {
      getResult().onPageChange(1);
    });
    await vi.waitFor(() => {
      const last = onUrlUpdate.mock.calls.at(-1)?.[0] as UrlUpdateEvent | undefined;
      expect(last?.searchParams.get("page")).toBeNull();
    });
  });

  it("onPageSizeChange updates the URL and resets the page param", async () => {
    const onUrlUpdate = vi.fn();
    const { getResult } = renderHook({ searchParams: "?page=3", onUrlUpdate });
    await act(async () => {
      getResult().onPageSizeChange(50);
    });
    await vi.waitFor(() => {
      const last = onUrlUpdate.mock.calls.at(-1)?.[0] as UrlUpdateEvent | undefined;
      expect(last?.searchParams.get("pageSize")).toBe("50");
      expect(last?.searchParams.get("page")).toBeNull();
    });
  });

  it("onPageSizeChange back to the default pageSize omits the param entirely", async () => {
    const onUrlUpdate = vi.fn();
    const { getResult } = renderHook({ searchParams: "?pageSize=50", onUrlUpdate });
    await act(async () => {
      getResult().onPageSizeChange(10);
    });
    await vi.waitFor(() => {
      const last = onUrlUpdate.mock.calls.at(-1)?.[0] as UrlUpdateEvent | undefined;
      expect(last?.searchParams.get("pageSize")).toBeNull();
    });
  });

  it("namespaces written URL keys with the prefix option", async () => {
    const onUrlUpdate = vi.fn();
    const { getResult } = renderHook({ hookOptions: { prefix: "orders" }, onUrlUpdate });
    await act(async () => {
      getResult().onPageChange(2);
    });
    await vi.waitFor(() => {
      const last = onUrlUpdate.mock.calls.at(-1)?.[0] as UrlUpdateEvent | undefined;
      expect(last?.searchParams.get("orders_page")).toBe("2");
      expect(last?.searchParams.get("page")).toBeNull();
    });
  });
});

describe("useDataGridUrlPagination: identity stability", () => {
  it("keeps the same onPageChange/onPageSizeChange references across re-renders with the same options", () => {
    const seen: UseDataGridUrlPaginationResult[] = [];
    const { rerender } = render(
      <NuqsTestingAdapter>
        <HookProbe onResult={(r) => seen.push(r)} />
      </NuqsTestingAdapter>,
    );
    rerender(
      <NuqsTestingAdapter>
        <HookProbe onResult={(r) => seen.push(r)} />
      </NuqsTestingAdapter>,
    );
    expect(seen[0]?.onPageChange).toBe(seen[1]?.onPageChange);
    expect(seen[0]?.onPageSizeChange).toBe(seen[1]?.onPageSizeChange);
  });
});

describe("useDataGridUrlPagination with DataGridUrlState", () => {
  type Row = { id: string; name: string };
  const rows: Row[] = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, name: `n${String(i).padStart(2, "0")}` }));
  const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name" }] as const);

  it.each([
    ["a sort", "?sort=name%3Adesc&page=3"],
    ["a search", "?q=n&page=3"],
    ["a grouping", "?group=name&page=3"],
  ])("keeps the page of a link that also restores %s, and goes back to page 1 on a later sort", async (_, searchParams) => {
    const onUrlUpdate = vi.fn<(event: UrlUpdateEvent) => void>();
    let probe: { actions: ReturnType<typeof useDataGridActions>; page: number } | undefined;
    function Probe() {
      probe = { actions: useDataGridActions(), page: useDataGridSelector((s) => s.page) };
      return null;
    }
    function Grid() {
      const pagination = useDataGridUrlPagination();
      return (
        <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} defaultGroupBy={[]} {...pagination}>
          <DataGridUrlState spec={["sort", "group", "search"]} />
          <Probe />
        </DataGridProvider>
      );
    }
    render(
      <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
        <Grid />
      </NuqsTestingAdapter>,
    );
    await act(async () => {});
    expect(probe?.page).toBe(3);
    expect(onUrlUpdate.mock.calls.map(([event]) => event.searchParams.get("page"))).not.toContain(null);
    act(() => probe?.actions.toggleSort("name"));
    await act(async () => {});
    expect(onUrlUpdate.mock.lastCall?.[0].searchParams.get("page")).toBeNull();
  });
});
