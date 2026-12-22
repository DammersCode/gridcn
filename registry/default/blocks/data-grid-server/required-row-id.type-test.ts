import { DataGridProvider, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

type NoId = { sku: string };
declare const rows: NoId[];
declare const optional: { id?: string }[];

export function pagesWithoutGetRowId() {
  // @ts-expect-error -- a row without `id` needs getRowId
  return useDataGridServerRows({ fetchRows: async () => ({ rows, totalRowCount: 1 }) });
}

export function scrollWithoutGetRowId() {
  // @ts-expect-error -- an optional `id` can be missing at runtime
  return useDataGridServerRows({ mode: "scroll", fetchRows: async () => ({ rows: optional, totalRowCount: 1 }) });
}

export function spreadsIntoTheGrid(columns: ColumnDef<NoId>[]) {
  const pages = useDataGridServerRows({ fetchRows: async ({ start }) => ({ rows, totalRowCount: start }), getRowId: (row) => row.sku });
  const scroll = useDataGridServerRows({ mode: "scroll", fetchRows: async ({ start }) => ({ rows, totalRowCount: start }), getRowId: (row) => row.sku });
  return [DataGridProvider({ ...pages.gridProps, columns, children: null }), DataGridProvider({ ...scroll.gridProps, columns, children: null })];
}

export function genericRows<TRow extends { id: string }>(fetchRows: () => Promise<{ rows: TRow[]; totalRowCount: number }>) {
  return useDataGridServerRows({ fetchRows });
}

export type NoIdResult = ReturnType<typeof useDataGridServerRows<NoId>>;
