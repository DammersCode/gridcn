import { act, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import type { InternalSyncProps } from "./types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; name: string; city: string; parentId?: string | null };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "city", header: "City", accessorKey: "city" },
];

const rows: Row[] = [
  { id: "a", name: "Ada", city: "Oslo" },
  { id: "b", name: "Bob", city: "Bern" },
  { id: "c", name: "Cy", city: "oslo" },
  { id: "d", name: "Oslo", city: "Rome" },
];

const store = (props: Record<string, unknown> = {}) =>
  createDataGridStore({ defaultData: rows, columns, getRowId: (row: Row) => row.id, ...props } as unknown as InternalSyncProps);

const shownIds = (s: StoreApi<DataGridStoreState>) => Array.from(s.getState().viewIndex, (i) => (s.getState().data[i] as Row).id);
const matchedIds = (s: StoreApi<DataGridStoreState>) => [...new Set(s.getState().searchMatches.map((m) => m.rowId))];

describe("searchMode", () => {
  it("hides the rows without a match by default", () => {
    const s = store();
    act(() => s.getState().actions.setSearchText("oslo"));
    expect({ mode: s.getState().searchMode, shown: shownIds(s) }).toEqual({ mode: "filter", shown: ["a", "c", "d"] });
  });

  it("highlights without hiding rows in highlight mode", () => {
    const s = store({ searchMode: "highlight" });
    act(() => s.getState().actions.setSearchText("oslo"));
    expect(shownIds(s)).toEqual(["a", "b", "c", "d"]);
    expect(matchedIds(s)).toEqual(["a", "c", "d"]);
  });

  it("shows exactly the rows with a match in filter mode, under the search options", () => {
    const s = store({ searchMode: "filter" });
    act(() => s.getState().actions.setSearchText("oslo"));
    expect(shownIds(s)).toEqual(["a", "c", "d"]);
    expect(matchedIds(s)).toEqual(shownIds(s));
    act(() => s.getState().actions.setSearchText("Oslo", { matchCase: true }));
    expect(shownIds(s)).toEqual(["a", "d"]);
    act(() => s.getState().actions.setSearchText("os", { matchCase: false, wholeCell: true }));
    expect(shownIds(s)).toEqual([]);
    act(() => s.getState().actions.setSearchText("", { wholeCell: false }));
    expect(shownIds(s)).toEqual(["a", "b", "c", "d"]);
  });

  it("searches the visible columns only, as the highlight does", () => {
    const s = store({ searchMode: "filter", defaultColumnLayout: { widths: {}, order: [], pins: {}, hidden: ["city"] } });
    act(() => s.getState().actions.setSearchText("oslo"));
    expect(shownIds(s)).toEqual(["d"]);
    act(() => s.getState().actions.setColumnHidden("city", false));
    expect(shownIds(s)).toEqual(["a", "c", "d"]);
  });

  it("starts filtered from a seeded search and combines with the column filters", () => {
    const s = store({ searchMode: "filter", defaultSearchText: "oslo", defaultFilterState: [{ columnId: "name", operator: "contains", value: "o" }] });
    expect(shownIds(s)).toEqual(["d"]);
  });

  it("moves a paginated grid to page 1 when the search changes", () => {
    const onPageChange = vi.fn();
    const s = store({ searchMode: "filter", defaultPageSize: 1, defaultPage: 3, onPageChange });
    act(() => s.getState().actions.setSearchText("oslo"));
    expect(s.getState().page).toBe(1);
    expect(shownIds(s)).toEqual(["a"]);
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it("keeps the ancestors of a match in a tree", () => {
    const tree = [
      { id: "p", name: "Parent", city: "Bern", parentId: null },
      { id: "k", name: "Kid", city: "Oslo", parentId: "p" },
      { id: "q", name: "Other", city: "Rome", parentId: null },
    ];
    const s = createDataGridStore({ defaultData: tree, columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId: (row: Row) => row.parentId ?? null, defaultExpanded: { ids: ["p"] }, searchMode: "filter" } as unknown as InternalSyncProps);
    act(() => s.getState().actions.setSearchText("oslo"));
    expect(shownIds(s)).toEqual(["p", "k"]);
  });

  it("leaves a server-filtered grid to the server", () => {
    const s = store({ searchMode: "filter", filterMode: "server" });
    act(() => s.getState().actions.setSearchText("oslo"));
    expect(shownIds(s)).toEqual(["a", "b", "c", "d"]);
  });

  it("follows a controlled searchText and a searchMode change", () => {
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const grid = (props: Partial<DataGridSyncProps<Row>>) => (
      <DataGridProvider defaultData={rows} columns={columns} getRowId={(row: Row) => row.id} {...props}>
        <Probe />
      </DataGridProvider>
    );
    const view = render(grid({ searchMode: "filter", searchText: "bern" }));
    expect(shownIds(api!)).toEqual(["b"]);
    view.rerender(grid({ searchMode: "filter", searchText: "rome" }));
    expect(shownIds(api!)).toEqual(["d"]);
    view.rerender(grid({ searchMode: "highlight", searchText: "rome" }));
    expect(shownIds(api!)).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps an edited row that leaves the search through a controlled-data echo after a text change", () => {
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    function Controlled() {
      const [data, setData] = useState<readonly Row[]>(rows);
      return (
        <DataGridProvider data={data} onDataChange={(next: readonly Row[]) => setData(next)} columns={columns} getRowId={(row: Row) => row.id}>
          <Probe />
        </DataGridProvider>
      );
    }
    render(<Controlled />);
    act(() => api!.getState().actions.setSearchText("o"));
    act(() => api!.getState().actions.setSearchText("os"));
    expect(shownIds(api!)).toEqual(["a", "c", "d"]);
    act(() => void api!.getState().actions.updateCells([{ rowId: "a", columnId: "city", value: "Rome" }], { source: "edit" }));
    expect(shownIds(api!)).toEqual(["a", "c", "d"]);
  });

  it("refuses a row move while the search hides rows", () => {
    const s = store({ searchMode: "filter" });
    act(() => s.getState().actions.setSearchText("oslo"));
    const before = s.getState().data;
    act(() => s.getState().actions.moveRowsAt(0, 1));
    expect(s.getState().data).toBe(before);
  });
});

describe("a search of several words", () => {
  it("filter mode keeps the rows where every word matches some cell", () => {
    const s = store();
    act(() => s.getState().actions.setSearchText("ada oslo"));
    expect(shownIds(s)).toEqual(["a"]);
    act(() => s.getState().actions.setSearchText("oslo rome"));
    expect(shownIds(s)).toEqual(["d"]);
  });

  it("highlight mode marks the cells of every word and keeps every row", () => {
    const s = store({ searchMode: "highlight" });
    act(() => s.getState().actions.setSearchText("ada oslo"));
    expect(shownIds(s)).toEqual(["a", "b", "c", "d"]);
    expect(s.getState().searchMatches.map((m) => m.rowId + ":" + m.columnId)).toEqual(["a:name", "a:city"]);
  });

  it("a longer text with another word does not reuse the rows of the shorter one", () => {
    const s = store();
    act(() => s.getState().actions.setSearchText("oslo"));
    act(() => s.getState().actions.setSearchText("oslo ada"));
    expect(shownIds(s)).toEqual(["a"]);
    act(() => s.getState().actions.setSearchText("oslo", { byWord: false }));
    act(() => s.getState().actions.setSearchText("oslo ada", { byWord: false }));
    expect(shownIds(s)).toEqual([]);
  });

  it("byWord: false holds for one call only", () => {
    const s = store();
    act(() => s.getState().actions.setSearchText("ada oslo", { byWord: false }));
    expect(shownIds(s)).toEqual([]);
    act(() => s.getState().actions.setSearchText("ada oslo"));
    expect(shownIds(s)).toEqual(["a"]);
  });
});
