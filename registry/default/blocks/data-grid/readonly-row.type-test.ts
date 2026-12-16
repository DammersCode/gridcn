import { DataGrid, defineColumns, createDataGridSelector, createDataGridHooks, type ColumnDef, type DataChange, type DataGridApi, type ReadonlyRow } from "./data-grid";

type Row = { id: string; name: string; age: number };
declare const rows: Row[];
declare const columns: ColumnDef<Row>[];

export function gridRowsRejectWrites() {
  DataGrid({
    data: rows,
    columns,
    getRowId: (row) => {
      // @ts-expect-error a row the grid hands out is read-only
      row.name = "x";
      return row.id;
    },
    onDataChange: (next: readonly ReadonlyRow<Row>[], change: DataChange<Row>) => {
      // @ts-expect-error onDataChange rows are read-only
      next[0]!.age = 1;
      const op = change.ops[0];
      // @ts-expect-error DataChange rows are read-only
      if (op && op.type !== "delete") op.row.age = 1;
    },
  });
  const useRows = createDataGridSelector<Row>();
  return function useFirstName() {
    const data = useRows((s) => s.data);
    // @ts-expect-error selector rows are read-only
    data[0]!.name = "x";
    return data[0]?.name;
  };
}

export function columnCallbacksStayCompatible() {
  const plainRead = (row: Row): string => row.name;
  const cols = defineColumns<Row>()([
    { id: "name", header: "Name", accessorFn: plainRead, type: "text" },
    { id: "age", header: "Age", accessorKey: "age", type: "number", readOnly: (row) => row.age > 1 },
    {
      id: "upper",
      header: "Upper",
      accessorFn: (row) => {
        // @ts-expect-error accessorFn rows are read-only
        row.name = "x";
        return row.name.toUpperCase();
      },
      setValue: (row, value: string) => ({ ...row, name: value }),
      type: "text",
    },
  ]);
  return cols;
}

// A setValue returns a plain row, and a read-only row still assigns to the plain type.
const readOnlyRow: ReadonlyRow<Row> = { id: "a", name: "b", age: 1 };
export const plain: Row = readOnlyRow;
// `unknown` rows stay `unknown`, so erased store code keeps compiling.
declare const unknownRow: unknown;
export const erased: ReadonlyRow<unknown> = unknownRow;

// The value type still comes from accessorFn through a read-only row.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const inferred = columnCallbacksStayCompatible();
export const upperIsString: Equal<string, ReturnType<NonNullable<(typeof inferred)[2]["accessorFn"]>>> = true;

export function sortAndConflictRowsAreReadOnly() {
  const cols = defineColumns<Row>()([
    {
      id: "age",
      header: "Age",
      accessorKey: "age",
      type: "number",
      sortCompare: (a, b) => {
        // @ts-expect-error sortCompare rows are read-only
        a.age = 1;
        return a.age - b.age;
      },
    },
  ]);
  DataGrid({
    data: rows,
    columns: cols,
    resolveSaveConflict: (ctx) => {
      // @ts-expect-error the grid's row in a save conflict is read-only
      ctx.mine.age = 1;
      return "mine";
    },
  });
}

export function apiReadsAreReadOnly(api: DataGridApi<Row>) {
  const row = api.getRow("a");
  // @ts-expect-error getRow rows are read-only
  if (row) row.name = "x";
  const { useDataGridRow } = createDataGridHooks<Row>();
  return function useShown() {
    const shown = useDataGridRow(0);
    // @ts-expect-error useDataGridRow rows are read-only
    if (shown) shown.age = 1;
    return shown?.name;
  };
}
