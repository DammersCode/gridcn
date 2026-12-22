import { createElement, type ComponentProps } from "react";
import { DataGrid, DataGridProvider, applyChange, defineColumns, useDataGridStoreProps, type ColumnDef, type DataChange, type DataGridProps, type RowIdProps } from "./data-grid";

type WithId = { id: string; name: string };
type NumberId = { id: number; name: string };
type NoId = { sku: string; name: string };
type OptionalId = { id?: string; name: string };

export function rowsWithAnId(rows: WithId[], columns: ColumnDef<WithId>[], numbered: NumberId[], numberedColumns: ColumnDef<NumberId>[]) {
  DataGrid({ data: rows, columns });
  DataGrid({ data: numbered, columns: numberedColumns });
  DataGrid({ data: [], columns: defineColumns<WithId>()([{ id: "name", header: "Name", accessorKey: "name" }]) });
  DataGridProvider({ data: rows, columns, children: null });
  return useDataGridStoreProps({ data: rows, columns });
}

export function rowsWithoutAnId(rows: NoId[], columns: ColumnDef<NoId>[], optional: OptionalId[], optionalColumns: ColumnDef<OptionalId>[]) {
  // @ts-expect-error -- a row without `id` needs getRowId
  DataGrid({ data: rows, columns });
  // @ts-expect-error -- an optional `id` can be missing at runtime
  DataGrid({ data: optional, columns: optionalColumns });
  // @ts-expect-error -- the provider has the same rule
  DataGridProvider({ data: rows, columns, children: null });
  // @ts-expect-error -- an undefined getRowId is no id
  DataGrid({ data: rows, columns, getRowId: undefined });
  // @ts-expect-error -- the store hook has the same rule
  useDataGridStoreProps({ data: rows, columns });
  DataGrid({ data: rows, columns, getRowId: (row) => row.sku });
  DataGrid({ data: optional, columns: optionalColumns, getRowId: (row, index) => row.id ?? String(index) });
  DataGridProvider({ data: rows, columns, getRowId: (row) => row.sku, children: null });
  return useDataGridStoreProps({ data: rows, columns, getRowId: (row) => row.sku });
}

export function callbacksKeepTheRowType(rows: NoId[], columns: ColumnDef<NoId>[], withId: WithId[], idColumns: ColumnDef<WithId>[]) {
  DataGrid({
    data: withId,
    columns: idColumns,
    // @ts-expect-error -- `name` is a string, not `any`
    onDataChange: (next) => void (next.map((row) => row.name) satisfies number[]),
  });
  DataGrid({
    data: rows,
    columns,
    // @ts-expect-error -- `sku` is a string, not `any`
    getRowId: (row) => String(row.sku satisfies number),
  });
}

export function inlineCallbacksCompile(withId: WithId[], columns: ColumnDef<WithId>[]) {
  DataGrid({ data: [{ id: "a", name: "A" }], columns });
  return DataGrid({ data: withId, columns, onDataChange: (next) => void (next.map((row) => row.name) satisfies string[]) });
}

export function changesOnAnArray(rows: WithId[], change: DataChange<WithId>, noId: NoId[], noIdChange: DataChange<NoId>) {
  // @ts-expect-error -- a row without `id` needs getRowId
  applyChange(noId, noIdChange);
  return [applyChange(rows, change), applyChange(noId, noIdChange, (row) => row.sku)];
}

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment -- an untyped response is the case under test */
export function untypedRows(response: any, columns: ColumnDef<WithId>[], unknownRows: unknown[], unknownColumns: ColumnDef<unknown>[]) {
  const literal = defineColumns<WithId>()([{ id: "name", header: "Name", accessorKey: "name" }]);
  DataGrid({ data: response, columns });
  DataGrid({ data: response, columns: literal });
  // @ts-expect-error -- unknown rows can lack an id
  DataGrid({ data: unknownRows, columns: unknownColumns });
  return DataGrid({ data: undefined, columns });
}
/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment */

export function componentAsAValue(rows: WithId[], columns: ColumnDef<WithId>[], noId: NoId[], noIdColumns: ColumnDef<NoId>[]) {
  const props: ComponentProps<typeof DataGrid<WithId>> = { data: rows, columns };
  const noIdProps: ComponentProps<typeof DataGrid<NoId>> = { data: noId, columns: noIdColumns, getRowId: (row) => row.sku };
  // @ts-expect-error -- a row without `id` needs getRowId
  createElement(DataGrid<NoId>, { data: noId, columns: noIdColumns });
  return [createElement(DataGrid<WithId>, props), createElement(DataGrid<NoId>, noIdProps)];
}

// An external store holds its own getRowId.
export function externalStore(store: ReturnType<typeof useDataGridStoreProps>["store"]) {
  DataGrid<NoId>({ store });
  DataGridProvider<NoId>({ store, children: null });
}

export function genericWrapper<TRow extends { id: string }>({ title, ...rest }: DataGridProps<TRow> & { title: string }) {
  return [title, DataGrid(rest)];
}

export function wrapperForOneRowType(props: DataGridProps<NoId> & RowIdProps<NoId>) {
  return DataGrid(props);
}

export function wrapperWithTheOptionalProp(props: DataGridProps<NoId>) {
  // @ts-expect-error -- the caller can leave out getRowId
  return DataGrid(props);
}

export function genericWrapperForAnyRow<TRow>({ title, ...rest }: DataGridProps<TRow> & RowIdProps<TRow> & { title: string }) {
  return [title, DataGrid(rest)];
}

export function genericWrapperWithGetRowId<TRow>(data: TRow[], columns: ColumnDef<TRow>[], getRowId: (row: TRow) => string) {
  // @ts-expect-error -- TRow can lack an id
  DataGrid({ data, columns });
  return DataGrid({ data, columns, getRowId });
}
