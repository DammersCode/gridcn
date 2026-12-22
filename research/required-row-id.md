# Required `getRowId`

A row type without a required string or number `id` field needs `getRowId`. Before, such a grid compiled and `defaultGetRowId` threw at the first read of a row id.

## Shape

`RowIdProps<TData>` is a union: a required `getRowId`, or rows (`data`, `defaultData`) of `TData & { id: string | number }`.

- `DataGrid` and `DataGridProvider` take `props & (ExternalStoreProps | RowIdProps<TData>)`. An external `store` holds its own `getRowId`.
- `useDataGridStoreProps` takes `props & RowIdProps<TData>`.
- `useDataGridServerRows` has the same union on the answer of `fetchRows`, in both modes. A groups answer has no rows and passes.
- `useDataGridState` and `applyChange` take the rows as an argument, so they have two overloads: `TData extends { id: string | number }`, or a required `getRowId`. The constraint also catches `useDataGridState<NoId>([])`, an empty start whose rows load later. `ReturnType<typeof useDataGridState<NoId>>` does not compile; `UseDataGridStateResult<NoId>` is that type.

`id?: string` counts as no id, because the default throws for a row without one. The props types (`DataGridProps`, `DataGridSyncProps`, the hook options) do not change. The runtime error stays: it covers `any` rows, JavaScript, and a grid with no `data` or a literal `data={[]}` that gets its first row later.

The rows in the union name `TData`, not only `{ id }`. With `{ id }` alone, an inline row such as `[{ id: "a", name: "A" }]` fails the check for unknown properties.

## Rejected shapes

- Conditional type, `props & ([TData] extends [{ id }] ? unknown : { getRowId })`: a wrapper with `TRow extends { id: string }` did not compile, and an inline `getRowId` of `useDataGridServerRows` got `unknown` rows.
- Overloads on the components with `TData extends { id: string | number }`: `createElement(DataGrid<Row>)` and `ComponentProps<typeof DataGrid<Row>>` read the last overload only, and `DataGrid<NoId>` as a value never compiled, also with `getRowId`. Untyped (`any`) rows next to `defineColumns` columns failed too.

## What stops compiling

- Rows without `id`, or with `id?`, and no `getRowId`.
- A wrapper that passes on `DataGridProps<TRow>` for a row type that can lack an `id`, without `getRowId` or `RowIdProps<TRow>`.

## Modes

Types only, except that `useDataGridState` returns the default `getRowId` in place of `undefined`. Client data, pages, scroll, grouping, and `sortMode="server"` run as before. No request or answer changes.
