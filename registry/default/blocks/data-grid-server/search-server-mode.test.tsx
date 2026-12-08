import { act, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DataGridProvider, useDataGridStoreApi, type DataGridStoreState } from "../data-grid/store";
import { dictionaryCount } from "../data-grid/store/search-columns";
import { searchViewCount } from "../data-grid/store/search-view-cache";
import type { ColumnDef } from "../data-grid/types";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridServerRows, type ServerRowsAnswer, type ServerRowsPageRequest } from "./use-data-grid-server-rows";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

function mountServerGrid() {
  const fetchRows = vi.fn(async ({ start, pageSize }: ServerRowsPageRequest<never>): Promise<ServerRowsAnswer<Row, never>> => ({ rows: Array.from({ length: pageSize }, (_, i) => ({ id: `r${start + i}`, name: i % 2 ? "Bold" : "Swift" })), totalRowCount: 40 }));
  let store!: StoreApi<DataGridStoreState>;
  function Grab() {
    store = useDataGridStoreApi();
    return null;
  }
  function Grid() {
    const server = useDataGridServerRows<Row>({ fetchRows, defaultPageSize: 10 });
    return (
      <DataGridProvider {...server.gridProps} columns={columns}>
        <Grab />
      </DataGridProvider>
    );
  }
  const view = render(<StrictMode><Grid /></StrictMode>);
  return { fetchRows, store: () => store, view };
}

const searchTexts = (fetchRows: ReturnType<typeof mountServerGrid>["fetchRows"]) => fetchRows.mock.calls.map(([request]) => request.spec.searchText);

describe("quick search under server filtering", () => {
  it("sends each search text to the server and refetches when it changes or clears", async () => {
    const { fetchRows, store } = mountServerGrid();
    await waitFor(() => expect(fetchRows).toHaveBeenCalled());
    for (const text of ["bo", "bol", ""]) {
      act(() => store().getState().actions.setSearchText(text));
      await waitFor(() => expect(searchTexts(fetchRows).at(-1)).toBe(text));
    }
    expect([...new Set(searchTexts(fetchRows))]).toEqual(["", "bo", "bol"]);
    expect(fetchRows.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("never builds or reads the client search index or kept views", async () => {
    const { fetchRows, store } = mountServerGrid();
    await waitFor(() => expect(fetchRows).toHaveBeenCalled());
    for (const text of ["bo", "bol", "bo", ""]) {
      act(() => store().getState().actions.setSearchText(text));
      await waitFor(() => expect(searchTexts(fetchRows).at(-1)).toBe(text));
    }
    const { dataWrite } = store().getState();
    expect({ dictionaries: dictionaryCount(dataWrite), views: searchViewCount(dataWrite) }).toEqual({ dictionaries: 0, views: 0 });
  });

  it("follows a client grid that gets new data, then server filtering, while a search is active", async () => {
    const rowsA: Row[] = [{ id: "a", name: "Bold Bear" }, { id: "b", name: "Swift Wolf" }];
    const rowsB: Row[] = [{ id: "c", name: "Swift Lion" }, { id: "d", name: "Bold Lion" }, { id: "e", name: "Bold Eagle" }];
    let store!: StoreApi<DataGridStoreState>;
    function Grab() {
      store = useDataGridStoreApi();
      return null;
    }
    const shown = () => Array.from(store.getState().viewIndex, (i) => (store.getState().data[i] as Row).id);
    const grid = (props: { data: Row[]; searchText: string; filterMode?: "server" }) => (
      <StrictMode>
        <DataGridProvider data={props.data} columns={columns} getRowId={(row: Row) => row.id} searchText={props.searchText} {...(props.filterMode ? { filterMode: props.filterMode } : {})}>
          <Grab />
        </DataGridProvider>
      </StrictMode>
    );
    const view = render(grid({ data: rowsA, searchText: "bold" }));
    expect(shown()).toEqual(["a"]);
    view.rerender(grid({ data: rowsA, searchText: "swift" }));
    expect(shown()).toEqual(["b"]);
    view.rerender(grid({ data: rowsB, searchText: "swift" }));
    expect(shown()).toEqual(["c"]);
    view.rerender(grid({ data: rowsB, searchText: "swift", filterMode: "server" }));
    expect(shown()).toEqual(["c", "d", "e"]);
  });

  it("keeps no client index or view for an uncontrolled search under filterMode=server", () => {
    let store!: StoreApi<DataGridStoreState>;
    function Grab() {
      store = useDataGridStoreApi();
      return null;
    }
    const rows: Row[] = [{ id: "a", name: "Bold Bear" }, { id: "b", name: "Swift Wolf" }];
    render(<DataGridProvider data={rows} columns={columns} getRowId={(row: Row) => row.id} filterMode="server"><Grab /></DataGridProvider>);
    for (const text of ["bold", "bo", ""]) act(() => store.getState().actions.setSearchText(text));
    expect({ shown: store.getState().viewIndex.length, dictionaries: dictionaryCount(store.getState().dataWrite), views: searchViewCount(store.getState().dataWrite) }).toEqual({ shown: 2, dictionaries: 0, views: 0 });
  });
});
