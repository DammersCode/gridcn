import type { ReactNode } from "react";
import { DataGrid, type ColumnDef, type DataGridActions, type MarkerCellRenderCtx, type ReadonlyRow, type SelectAllMatchingResult } from "./data-grid";

type Row = { id: string; name: string; locked: boolean };
declare const rows: Row[];
declare const columns: ColumnDef<Row>[];
declare const actions: DataGridActions<Row>;

export function isRowSelectableReadsTheRow() {
  DataGrid({
    data: rows,
    columns,
    isRowSelectable: (row, rowId) => {
      row satisfies ReadonlyRow<Row>;
      rowId satisfies string;
      return !row.locked;
    },
    enableMultiRowSelection: false,
  });
  // @ts-expect-error the row has no `nope` field
  DataGrid({ data: rows, columns, isRowSelectable: (row) => row.nope === true });
  // @ts-expect-error the predicate returns a boolean
  DataGrid({ data: rows, columns, isRowSelectable: (row) => row.name });
  // @ts-expect-error enableMultiRowSelection is a boolean
  DataGrid({ data: rows, columns, enableMultiRowSelection: "no" });
}

export function byWordIsABoolean() {
  actions.setSearchText("ada london", { byWord: false });
  // @ts-expect-error byWord is a boolean
  actions.setSearchText("ada london", { byWord: "no" });
}

export function sortingOrderTakesDirectionsOnly() {
  const newestFirst = ["desc", "asc", null] as const;
  const column: ColumnDef<Row> = { id: "name", header: "Name", accessorKey: "name", sortingOrder: newestFirst };
  // @ts-expect-error "up" is no sort direction
  const typo: ColumnDef<Row> = { id: "name", header: "Name", accessorKey: "name", sortingOrder: ["up"] };
  return [column, typo];
}

export function textFlagsAreBooleans() {
  DataGrid({ data: rows, columns, tooltipWhenTruncated: true, ignoreDiacritics: true });
  // @ts-expect-error tooltipWhenTruncated is a boolean
  DataGrid({ data: rows, columns, tooltipWhenTruncated: "yes" });
  // @ts-expect-error ignoreDiacritics is a boolean
  DataGrid({ data: rows, columns, ignoreDiacritics: "yes" });
}

export function selectAllMatchingNarrowsEveryReason(): string {
  const result: SelectAllMatchingResult = actions.selectAllMatching();
  if (result.ok) return "ok";
  switch (result.reason) {
    case "disabled":
    case "needs-across-filters":
    case "needs-total-row-count":
    case "server-held":
    case "too-many-checks":
      return result.reason;
    default:
      return result.reason satisfies never;
  }
}

export function markerCtxCarriesIsSelectable(ctx: MarkerCellRenderCtx): ReactNode {
  ctx.isSelectable satisfies boolean;
  // @ts-expect-error isSelectable is required
  const partial: MarkerCellRenderCtx = { ...ctx, isSelectable: undefined };
  return partial.isChecked && ctx.isSelectable ? "checked" : null;
}
