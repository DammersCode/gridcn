"use client";

import { useMemo, type ReactNode } from "react";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridSearch, DataGridToolbar } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type FileRow = { id: string; parent: string | null; name: string; kind: "Folder" | "File"; owner: string };

/** `items[index]`, or a RangeError when it is missing, which would be a bug in this fixed data. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`No item at index ${index}`);
  return item;
}

const OWNERS = ["Ada", "Grace", "Linus", "Margaret", "Ken"];
const EXTENSIONS = ["ts", "tsx", "md", "json", "css", "png", "svg", "txt", "yml"];
// Each roadmap file sits under a folder that starts closed.
const ROADMAPS = new Set(["p1.2.3", "p5.1.0"]);

/** 8 projects with 5 modules each, 5 parts in each module, and 9 files in every part, plus 2 roadmap files: 2,050 rows. */
function generateFiles(): FileRow[] {
  const rows: FileRow[] = [];
  const add = (id: string, parent: string | null, name: string, kind: FileRow["kind"]) => rows.push({ id, parent, name, kind, owner: at(OWNERS, rows.length % OWNERS.length) });
  for (let a = 0; a < 8; a++) {
    add(`p${a}`, null, `project-${a + 1}`, "Folder");
    for (let b = 0; b < 5; b++) {
      add(`p${a}.${b}`, `p${a}`, `module-${b + 1}`, "Folder");
      for (let c = 0; c < 5; c++) {
        const part = `p${a}.${b}.${c}`;
        add(part, `p${a}.${b}`, `part-${c + 1}`, "Folder");
        EXTENSIONS.forEach((extension, d) => add(`${part}.${d}`, part, `file-${a}${b}${c}${d}.${extension}`, "File"));
        if (ROADMAPS.has(part)) add(`${part}.roadmap`, part, "roadmap.md", "File");
      }
    }
  }
  return rows;
}

const columns = defineColumns<FileRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 240, flex: 1 },
  { id: "kind", header: "Kind", accessorKey: "kind", type: "select", options: { choices: ["Folder", "File"] }, width: 90 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "select", options: { choices: OWNERS }, width: 110 },
] as const);

const getRowId = (row: FileRow) => row.id;
const getParentId = (row: FileRow) => row.parent;
const startExpanded = { mode: "expanded" as const, ids: ["p1", "p5.1", "p6"] };

/** A file tree of 2,050 rows with the toolbar search. A search finds the rows under closed folders too, and Next opens their folders. */
export default function DataGridTreeSearchDemo(): ReactNode {
  const rows = useMemo(() => generateFiles(), []);
  return (
    <div className="flex w-full flex-col gap-2">
      <DataGridProvider defaultData={rows} columns={columns} getRowId={getRowId} tree={treeData} getParentId={getParentId} defaultExpanded={startExpanded} searchMode="highlight">
        <DataGridToolbar>
          <DataGridSearch placeholder="Search, e.g. roadmap" />
        </DataGridToolbar>
        <div className="h-[380px] overflow-hidden rounded-md border border-border">
          <DataGridRoot aria-label="Project files" className="h-full rounded-[inherit] border-none">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </div>
      </DataGridProvider>
    </div>
  );
}
