import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, type ColumnDef } from "../data-grid";
import { useDataGridSelector } from "../data-grid-sdk";

type Row = { id: string };
const data: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }));
const columns: ColumnDef<Row, unknown>[] = [{ id: "id", header: "Id", accessorKey: "id" }];

afterEach(cleanup);

function setup(props: { defaultPage?: number | (() => number | undefined); defaultPageSize?: number | null | (() => number | null | undefined) }) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataGridProvider data={data} columns={columns} getRowId={(row: Row) => row.id} {...props}>
      {children}
    </DataGridProvider>
  );
  return renderHook(() => ({ page: useDataGridSelector((s) => s.page), pageSize: useDataGridSelector((s) => s.pageSize) }), { wrapper });
}

describe("function seeds of the page and the page size", () => {
  it("reads defaultPageSize and defaultPage from a function after mount", () => {
    const { result } = setup({ defaultPageSize: () => 10, defaultPage: () => 3 });
    expect(result.current).toEqual({ page: 3, pageSize: 10 });
  });
});
