"use client";

import { useMemo, useState, type ReactNode } from "react";
import { DataGrid, type ColumnDefOf, type DataGridColumnActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridFill } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";

type SheetRow = { id: string } & Record<string, string>;

const initialColumnIds = ["c1", "c2", "c3"];
const initialRows: SheetRow[] = [
  { id: "r1", c1: "Item", c2: "Owner", c3: "Cost" },
  { id: "r2", c1: "Venue", c2: "Lee", c3: "1200" },
  { id: "r3", c1: "Catering", c2: "Kim", c3: "850" },
];

/** The spreadsheet name of a column: A to Z, then AA, AB, and so on. */
function columnLetters(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : columnLetters(Math.floor(index / 26) - 1) + letter;
}

function createRow(): SheetRow {
  return { id: crypto.randomUUID() };
}

/** A sheet that grows: scroll down or right, type into any blank cell, paste a block over the edge, and undo each step with Ctrl+Z. */
export default function DataGridSheetDemo(): ReactNode {
  const [columnIds, setColumnIds] = useState(initialColumnIds);
  const history = useDataGridHistory<SheetRow>();
  const fill = useDataGridFill();

  const columns = useMemo<ColumnDefOf<SheetRow>[]>(() => columnIds.map((id, index) => ({ id, header: columnLetters(index), accessorKey: id, type: "text", width: 120 })), [columnIds]);
  const columnActions = useMemo<DataGridColumnActions<SheetRow>>(
    () => ({
      insert: ({ index, count, column }) => {
        const added = column ? [column.id] : Array.from({ length: count }, () => crypto.randomUUID());
        setColumnIds((prev) => [...prev.slice(0, index), ...added, ...prev.slice(index)]);
      },
      remove: (ids) => setColumnIds((prev) => prev.filter((id) => !ids.includes(id))),
    }),
    [],
  );

  return (
    <DataGrid
      className="h-80 w-full"
      aria-label="Sheet"
      defaultData={initialRows}
      columns={columns}
      createRow={createRow}
      columnActions={columnActions}
      spareRow="grow"
      spareColumn="grow"
      rowMarkers="number"
      plugins={[history.plugin, fill.plugin]}
    />
  );
}
