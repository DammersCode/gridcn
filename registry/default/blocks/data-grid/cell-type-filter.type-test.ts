/**
 * Compile-time-only check: `filter.setValues` and `filter.match` receive the options of the column or cell type,
 * without losing inference in `defineCellType` and `defineColumns`. The tsc gate typechecks this file.
 */
import type { FC } from "react";
import { defineCellType, defineColumns, type AnyCellType, type CellType, type CellTypeFilter, type ColumnDef, type CustomFilterOperator, type FilterSpec } from "./data-grid";

type Unit = { unit: string; step?: number | undefined };
const Noop: FC = () => null;
const base = {
  Cell: Noop,
  Editor: Noop,
  toText: (value: number) => String(value),
  fromText: (text: string) => Number(text),
  clearValue: () => 0,
  isEmpty: (value: number) => Number.isNaN(value),
};

export const measured = defineCellType({
  ...base,
  toDisplayText: (value: number, options?: Unit) => `${value} ${options?.unit ?? ""}`,
  filter: {
    setValues: (value, options) => [{ value: String(value), label: options?.unit ?? "" }],
    match: (value, _filter, options) => options?.step !== 0 && value !== null,
  },
});
export const measuredOptions: CellType<unknown, number, Unit> = measured;

export const wrongOption = defineCellType({
  ...base,
  toDisplayText: (value: number, options?: Unit) => `${value} ${options?.unit ?? ""}`,
  filter: {
    setValues: (_value, options) => {
      // @ts-expect-error Unit has no locale
      void options?.locale;
      return [];
    },
  },
});

export const keyed = defineCellType("number", {
  ...base,
  filter: { setValues: (value, options) => [{ value: String(value), label: options?.locale ?? "" }] },
});

export const twoArgumentMatch: CellType<unknown, number, Unit> = { ...base, filter: { match: (value, filter) => value === filter.value } };
export const unknownOptions: CellType<unknown, number, Unit> = { ...base, filter: { setValues: (_value, _options: unknown) => [] } };
export const registry: Record<string, AnyCellType> = { measured, keyed };
export const sharedFilter: CellTypeFilter = measured.filter!;

type Row = { id: string; price: number; size: number };
const anyFilter: CellTypeFilter = { setValues: () => [] };
export const columns = defineColumns<Row, { measured: typeof measured }>()([
  { id: "price", header: "Price", accessorKey: "price", type: "number", filter: { setValues: (value, options) => [{ value: String(value), label: options?.locale ?? "" }] } },
  { id: "size", header: "Size", accessorKey: "size", type: "measured", filter: { match: (_value, _filter, options) => options?.unit === "cm" } },
  { id: "shared", header: "Shared", accessorFn: (row) => row.size, type: "number", filter: anyFilter },
  {
    id: "wrong",
    header: "Wrong",
    accessorKey: "price",
    type: "number",
    filter: {
      setValues: (_value, options) => {
        // @ts-expect-error a number column has no unit option
        void options?.unit;
        return [];
      },
    },
  },
]);
export const gridColumns: readonly ColumnDef<Row, unknown>[] = columns;

export const optionalOperator: CustomFilterOperator = { id: "inRegion", label: "in region", requiresValue: false };
export const stampedSpec: FilterSpec = { columnId: "city", operator: "inRegion", value: "", requiresValue: false };
// @ts-expect-error the grid stamps only false; true is the default
export const wrongStamp: FilterSpec = { columnId: "city", operator: "inRegion", requiresValue: true };
