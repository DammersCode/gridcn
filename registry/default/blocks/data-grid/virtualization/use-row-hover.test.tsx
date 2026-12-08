import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from "../store";
import type { ColumnDef } from "../types";
import { useRowHover } from "./use-row-hover";
import { uniformGeometry } from "./row-geometry";

type Row = { id: string; name: string };

const GEOMETRY = uniformGeometry(3, 36);
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [
  { id: "b", name: "b" },
  { id: "a", name: "a" },
];

describe("useRowHover", () => {
  it("does not re-render its host when viewIndex changes", () => {
    let renders = 0;
    let api: StoreApi<DataGridStoreState> | null = null;
    function Host() {
      renders++;
      api = useDataGridRawStore();
      const ref = useRef<HTMLElement | null>(null);
      useRowHover(ref, GEOMETRY);
      return null;
    }
    render(
      <DataGridProvider defaultData={rows} columns={columns} getRowId={(row) => row.id}>
        <Host />
      </DataGridProvider>,
    );
    const before = renders;
    act(() => api!.getState().actions.setSortState([{ columnId: "name", direction: "asc" }]));
    expect(api!.getState().viewIndex).toEqual([1, 0]);
    expect(renders).toBe(before);
  });
});
