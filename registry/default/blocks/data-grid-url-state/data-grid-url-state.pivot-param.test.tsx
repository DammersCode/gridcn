import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NuqsTestingAdapter, type UrlUpdateEvent } from "nuqs/adapters/testing";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { DataGridUrlState } from "./data-grid-url-state";

afterEach(cleanup);

type Row = { id: string; region: string; year: number; amount: number };

const rows: Row[] = [
  { id: "r0", region: "EU", year: 2024, amount: 1 },
  { id: "r1", region: "US", year: 2025, amount: 2 },
];

const columns = defineColumns<Row>()([
  { id: "region", header: "Region", accessorKey: "region", type: "text" },
  { id: "year", header: "Year", accessorKey: "year", type: "number" },
  { id: "amount", header: "Amount", accessorKey: "amount", type: "number", aggregate: "sum" },
] as const);

let api: StoreApi<DataGridStoreState>;
function Capture() {
  api = useDataGridStoreApi();
  return null;
}

function mount(searchParams: string, onUrlUpdate?: (e: UrlUpdateEvent) => void) {
  return render(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <DataGridProvider columns={columns} defaultData={rows} getRowId={(r: Row) => r.id} defaultGroupBy={[]}>
        <Capture />
        <DataGridUrlState />
      </DataGridProvider>
    </NuqsTestingAdapter>,
  );
}

describe("URL pivot param", () => {
  it("a deep link seeds the pivot column next to groupBy", () => {
    mount("?group=region&pivot=year");
    expect(api.getState().pivotColumnIds).toEqual(["year"]);
  });

  it("ignores a pivot column that is unknown or a group column", () => {
    mount("?group=region&pivot=region");
    expect(api.getState().pivotColumnIds).toEqual([]);
  });

  it("writes pivot when the user pivots and removes it when the user ungroups", async () => {
    const onUrlUpdate = (e: UrlUpdateEvent) => updates.push(e);
    const updates: UrlUpdateEvent[] = [];
    mount("", onUrlUpdate);
    act(() => api.getState().actions.setGroupBy(["region"]));
    act(() => api.getState().actions.setPivot({ columnIds: ["year"] }));
    await new Promise((r) => setTimeout(r, 80));
    expect(updates.at(-1)?.searchParams.get("pivot")).toBe("year");
    act(() => api.getState().actions.setGroupBy([]));
    await new Promise((r) => setTimeout(r, 80));
    expect(updates.at(-1)?.searchParams.get("pivot")).toBeNull();
  });
});
