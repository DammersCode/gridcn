import { DataGrid, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "./use-data-grid-state";

type NoId = { sku: string };

export function withoutGetRowId(rows: NoId[]) {
  // @ts-expect-error -- a row without `id` needs getRowId
  return useDataGridState(rows);
}

export function optionsWithoutGetRowId(rows: { id?: string }[]) {
  // @ts-expect-error -- an optional `id` can be missing at runtime
  return useDataGridState(rows, { capacity: 5 });
}

export function spreadsIntoTheGrid(rows: NoId[], columns: ColumnDef<NoId>[]) {
  const grid = useDataGridState(rows, { getRowId: (row) => row.sku });
  return DataGrid({ ...grid, columns });
}

export function genericSpread<TRow extends { id: string }>(rows: TRow[], columns: ColumnDef<TRow>[]) {
  return DataGrid({ ...useDataGridState(rows), columns });
}

export function emptyStart() {
  // @ts-expect-error -- the rows that load later have no `id`
  useDataGridState<NoId>([]);
  return useDataGridState<NoId>([], { getRowId: (row) => row.sku });
}
