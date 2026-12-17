"use client";

import { useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  useDataGridActions,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type FileRow = { id: string; parent: string | null; name: string; kind: "Folder" | "File"; size: number | null; owner: string };

/** `items[index]`, or a RangeError when it is missing, which would be a bug in this fixed data. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`No item at index ${index}`);
  return item;
}

const OWNERS = ["Ada", "Grace", "Linus", "Margaret", "Ken"];
const EXTENSIONS = ["ts", "tsx", "md", "json", "css", "png", "svg", "txt", "yml"];

/** 10 top folders with 10 folders each, 10 more in each of those, and 9 files in every innermost folder: 10,110 rows. */
function generateFiles(): FileRow[] {
  const rows: FileRow[] = [];
  const folder = (id: string, parent: string | null, name: string) => rows.push({ id, parent, name, kind: "Folder", size: null, owner: at(OWNERS, rows.length % OWNERS.length) });
  for (let a = 0; a < 10; a++) {
    const top = `f${a}`;
    folder(top, null, `project-${a + 1}`);
    for (let b = 0; b < 10; b++) {
      const mid = `${top}.${b}`;
      folder(mid, top, `module-${b + 1}`);
      for (let c = 0; c < 10; c++) {
        const leaf = `${mid}.${c}`;
        folder(leaf, mid, `part-${c + 1}`);
        for (let d = 0; d < EXTENSIONS.length; d++) {
          rows.push({ id: `${leaf}.${d}`, parent: leaf, name: `file-${a}${b}${c}${d}.${EXTENSIONS[d]}`, kind: "File", size: ((a * 7919 + b * 104729 + c * 1299709 + d * 15485863) % 90_000) + 120, owner: at(OWNERS, (a + b + c + d) % OWNERS.length) });
        }
      }
    }
  }
  return rows;
}

const columns = defineColumns<FileRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 220, flex: 1 },
  { id: "kind", header: "Kind", accessorKey: "kind", type: "select", options: { choices: ["Folder", "File"] }, width: 90 },
  { id: "size", header: "Size (bytes)", accessorKey: "size", type: "number", width: 110 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "select", options: { choices: OWNERS }, width: 100 },
] as const);

const getRowId = (row: FileRow) => row.id;
const getParentId = (row: FileRow) => row.parent;

function TreeControls(): ReactNode {
  const actions = useDataGridActions();
  return (
    <div className="flex flex-wrap gap-2">
      <Input
        className="w-56"
        aria-label="Filter by name"
        placeholder="Filter by name, e.g. 4321"
        onChange={(event) => {
          const text = event.target.value.trim();
          actions.setFilterState(text ? [{ columnId: "name", operator: "contains", value: text }] : []);
        }}
      />
      <Button size="sm" variant="outline" onClick={() => actions.expandAll()}>
        Expand all
      </Button>
      <Button size="sm" variant="outline" onClick={() => actions.collapseAll()}>
        Collapse all
      </Button>
    </div>
  );
}

/** A file tree of 10,110 rows. A filter keeps each match with its folders and opens them; a sort orders the rows inside each folder. */
export default function DataGridTreeDataDemo(): ReactNode {
  const rows = useMemo(() => generateFiles(), []);
  return (
    <div className="flex w-full flex-col gap-2">
      <DataGridProvider defaultData={rows} columns={columns} getRowId={getRowId} tree={treeData} getParentId={getParentId} enableRowDelete>
        <TreeControls />
        <div className="h-[380px] overflow-hidden rounded-md border border-border">
          <DataGridContextMenu className="flex h-full flex-col">
            <DataGridRoot aria-label="Project files" className="h-full rounded-[inherit] border-none">
              <DataGridHeader />
              <DataGridBody />
            </DataGridRoot>
          </DataGridContextMenu>
        </div>
      </DataGridProvider>
    </div>
  );
}
