import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRowId, useDataGridRowIds, type DataGridSyncProps } from "../store";
import { holeRowId } from "./compute";

type Row = { id: string; team: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "team", header: "Team", accessorKey: "team" },
];

function wrapperOf(data: Row[], overrides: Partial<DataGridSyncProps<Row>> = {}) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id} {...overrides}>
        {children}
      </DataGridProvider>
    );
  };
}

// guard: pins the row id of a data row, a hole and a group row in both hooks
describe("useDataGridRowId and useDataGridRowIds", () => {
  it("give the getRowId result for a row and the placeholder id for a hole", () => {
    // eslint-disable-next-line no-sparse-arrays
    const data = [{ id: "a", team: "x" }, , { id: "c", team: "y" }] as Row[];
    const wrapper = wrapperOf(data);
    expect(renderHook(() => useDataGridRowId(0), { wrapper }).result.current).toBe("a");
    expect(renderHook(() => useDataGridRowId(1), { wrapper }).result.current).toBe(holeRowId(1));
    expect(renderHook(() => useDataGridRowIds([2, 1, 0]), { wrapper }).result.current).toEqual(["c", holeRowId(1), "a"]);
  });

  it("give the group id for a group row and undefined past the end", () => {
    const wrapper = wrapperOf([{ id: "a", team: "x" }], { groupBy: ["team"] });
    const single = renderHook(() => useDataGridRowId(0), { wrapper }).result.current;
    expect(typeof single).toBe("string");
    expect(single).not.toBe("a");
    expect(renderHook(() => useDataGridRowIds([0, 9]), { wrapper }).result.current).toEqual([single, undefined]);
  });
});
