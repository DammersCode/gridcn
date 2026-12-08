import { DataGrid, type ColumnDef, type DataGridApi } from "./data-grid";

type Row = { id: string; name: string };
declare const rows: Row[];
declare const columns: ColumnDef<Row>[];

export function readStateIsAnAllowlist(api: DataGridApi<Row>) {
  const state = api.store.getState();
  // @ts-expect-error -- consumer callbacks are not part of the read state
  const onSave: unknown = state.onSave;
  // @ts-expect-error -- consumer callbacks are not part of the read state
  const processPaste: unknown = state.processPaste;
  const held: boolean = state.serverHeld;
  return { onSave, processPaste, held, sorts: state.sortState, rows: state.data };
}

export function serverHeldIsNoProp() {
  // @ts-expect-error -- only the server add-on sets serverHeld
  return DataGrid({ data: rows, columns, serverHeld: true });
}
