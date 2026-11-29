"use client";

import { useMemo, useState, type ReactNode } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { createRemoteServer } from "./fake-remote-server";

type FileRow = { id: string; parentId: string | null; name: string; size: number | null; childCount: number };

/** 8 projects with 6 modules each and 10 files in every module: 536 rows. */
function generateFiles(): FileRow[] {
  const rows: FileRow[] = [];
  for (let a = 0; a < 8; a++) {
    const project = `p${a}`;
    rows.push({ id: project, parentId: null, name: `project-${a + 1}`, size: null, childCount: 6 });
    for (let b = 0; b < 6; b++) {
      const folder = `${project}.${b}`;
      rows.push({ id: folder, parentId: project, name: `module-${b + 1}`, size: null, childCount: 10 });
      for (let c = 0; c < 10; c++) rows.push({ id: `${folder}.${c}`, parentId: folder, name: `file-${a}${b}${c}.ts`, size: ((a * 7919 + b * 104729 + c * 1299709) % 90_000) + 120, childCount: 0 });
    }
  }
  return rows;
}

const columns = defineColumns<FileRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 220, flex: 1 },
  { id: "size", header: "Size (bytes)", accessorKey: "size", type: "number", width: 120 },
] as const);

/** A file tree that a fake server sends one list at a time: each open folder is one `fetchRows` request with `tree: { parentId }`. */
export default function DataGridServerTreeDemo(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: generateFiles() }), []);
  const [lastParent, setLastParent] = useState<string | null>();
  const server = useDataGridServerRows<FileRow>({
    mode: "scroll",
    getRowId: (row) => row.id,
    getParentId: (row) => row.parentId,
    hasChildren: (row) => row.childCount,
    fetchRows: async ({ spec, start, end, tree, signal }) => {
      const parentId = tree?.parentId ?? null;
      setLastParent(parentId);
      const filters = [parentId === null ? { columnId: "parentId", operator: "empty" } : { columnId: "parentId", operator: "equals", value: parentId }];
      const list = await remote.fetchRange({ start, end, filters, sorts: spec.sorts, signal });
      return { rows: list.rows, totalRowCount: list.total };
    },
  });
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Last request: <code>{lastParent === undefined ? "none yet" : `tree: { parentId: ${JSON.stringify(lastParent)} }`}</code>
      </p>
      <div className="flex h-[360px] flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider {...server.providerProps} tree={treeData} columns={columns} headerClickBehavior="sort" readOnly>
          <DataGridRoot aria-label="Project files on the server" className="min-h-0 flex-1 rounded-[inherit] border-none" {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    </div>
  );
}
