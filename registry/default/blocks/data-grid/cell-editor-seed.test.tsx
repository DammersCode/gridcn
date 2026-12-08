import { act, render } from "@testing-library/react";
import { StrictMode, useEffect, useLayoutEffect } from "react";
import { expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef } from "./data-grid";
import { useDataGridRawStore } from "./store";
import { textCellType } from "./cell-types/cell-types";
import type { CellEditorProps, CellType } from "./types";

type Row = { id: string; name: string };

function SeedingEditor({ onChange, commit }: CellEditorProps<unknown, string>) {
  useLayoutEffect(() => onChange("seeded"), [onChange]);
  useEffect(() => commit(), [commit]);
  return null;
}

it.each([false, true])("keeps an onChange that the editor calls in its mount layout effect (StrictMode %s)", (strict) => {
  const seeding = { ...textCellType, Editor: SeedingEditor } as CellType;
  const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "seeding" }];
  const onDataChange = vi.fn();
  let store: ReturnType<typeof useDataGridRawStore> | null = null;
  function Probe() {
    store = useDataGridRawStore();
    return null;
  }
  const grid = <DataGrid defaultData={[{ id: "a", name: "old" }]} columns={columns} getRowId={(r: Row) => r.id} cellTypes={{ seeding }} onDataChange={onDataChange} toolbar={<Probe />} />;
  render(strict ? <StrictMode>{grid}</StrictMode> : grid);
  act(() => store!.getState().actions.startEditing({ rowId: "a", columnId: "name" }));
  expect(onDataChange.mock.calls.at(-1)?.[0]).toEqual([{ id: "a", name: "seeded" }]);
});
