/**
 * Compile-time-only check that `pnpm types:check:strict` runs: with `exactOptionalPropertyTypes`, the documented
 * spreads compile, an optional prop takes `undefined`, a copied cell type removes `chips` with `undefined`, and every add-on
 * `labels` option takes a key set to `undefined`.
 */
import type { ReactNode } from "react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, urlCellType } from "./data-grid";
import { useDataGridState } from "../data-grid-history/data-grid-history";
import { multiSelectCellType } from "../data-grid-multi-select/data-grid-multi-select";
import { DataGridPaginationBar, useDataGridPagination } from "../data-grid-pagination/data-grid-pagination";
import { useDataGridServerRows } from "../data-grid-server/data-grid-server";
import type { UseDataGridCommentsOptions } from "../data-grid-comments/data-grid-comments";
import type { DateTimeOptions } from "../data-grid-date-time/data-grid-date-time";
import type { LookupOptions } from "../data-grid-lookup/data-grid-lookup";
import type { MultiSelectOptions } from "../data-grid-multi-select/data-grid-multi-select";
import type { DataGridPaginationBarProps } from "../data-grid-pagination/data-grid-pagination";
import type { DataGridStatusBarProps } from "../data-grid-status-bar/data-grid-status-bar";
import type { DataGridViewsProps } from "../data-grid-views/data-grid-views";

type Row = { id: string; name: string; tags: readonly string[] };

const rows: Row[] = [{ id: "1", name: "Ada", tags: ["a"] }];
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", width: undefined },
  { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options: { choices: ["a", "b"], maxChips: undefined } },
  { id: "upper", header: "Upper", accessorFn: (row) => row.name.toUpperCase(), setValue: undefined, renderCell: undefined },
  { id: "named", header: "Named", accessorKey: "name", setValue: (row, value) => ({ ...row, name: value.trim() }) },
]);

const plainTags = { ...multiSelectCellType, Cell: () => null, chips: undefined };
const plainLinks = { ...urlCellType, href: undefined, compare: undefined, toSearchText: undefined, toDisplayText: undefined, isEqual: undefined, resolveTexts: undefined };
const maybe = (): boolean | undefined => undefined;

export function Spreads(): ReactNode {
  const grid = useDataGridState(rows);
  const { pager } = useDataGridPagination({ data: rows, defaultPageSize: 25 });
  const server = useDataGridServerRows<Row>({ defaultPageSize: 25, fetchRows: async () => ({ rows, totalRowCount: rows.length }) });
  return (
    <>
      <DataGrid {...grid} columns={columns} cellTypes={{ multiSelect: multiSelectCellType, plainTags, plainLinks }} readOnly={maybe()} onSave={undefined} />
      <DataGridPaginationBar {...pager} />
      <DataGrid {...server.gridProps} columns={columns} />
      <DataGridProvider {...server.providerProps} columns={columns} labels={{ toolbar: { searchPlaceholder: undefined } }}>
        <DataGridRoot {...server.rootProps} className={undefined}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </>
  );
}

export const addOnLabels: [
  UseDataGridCommentsOptions["labels"],
  DateTimeOptions["labels"],
  LookupOptions["labels"],
  MultiSelectOptions["labels"],
  DataGridPaginationBarProps["labels"],
  DataGridStatusBarProps["labels"],
  DataGridViewsProps["labels"],
] = [{ unknownAuthor: undefined }, { placeholder: undefined }, { searching: undefined }, { search: undefined }, { firstPage: undefined }, { count: undefined }, { views: undefined }];
