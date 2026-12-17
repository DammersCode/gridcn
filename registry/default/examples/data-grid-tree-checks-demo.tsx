"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Task = { id: string; parentId: string | null; name: string; owner: string };

const tasks: Task[] = [
  { id: "1", parentId: null, name: "Launch the website", owner: "Ada" },
  { id: "1.1", parentId: "1", name: "Write the copy", owner: "Grace" },
  { id: "1.1.1", parentId: "1.1", name: "Home page", owner: "Grace" },
  { id: "1.1.2", parentId: "1.1", name: "Pricing page", owner: "Linus" },
  { id: "1.2", parentId: "1", name: "Design the pages", owner: "Margaret" },
  { id: "1.2.1", parentId: "1.2", name: "Wireframes", owner: "Margaret" },
  { id: "1.2.2", parentId: "1.2", name: "Final mockups", owner: "Ken" },
  { id: "2", parentId: null, name: "Plan the event", owner: "Ken" },
  { id: "2.1", parentId: "2", name: "Book the venue", owner: "Ada" },
  { id: "2.2", parentId: "2", name: "Send the invites", owner: "Linus" },
];

const columns = defineColumns<Task>()([
  { id: "name", header: "Task", accessorKey: "name", type: "text", width: 240, flex: 1 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "text", width: 120 },
] as const);

/** `checkSubtree` makes a checked parent check its descendants, also under a closed parent; a partly checked parent shows a mixed box. */
export default function DataGridTreeChecksDemo(): ReactNode {
  const [checkSubtree, setCheckSubtree] = useState(true);
  const [checked, setChecked] = useState(0);
  const toggle = () => {
    setCheckSubtree((value) => !value);
    setChecked(0);
  };

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={checkSubtree ? "default" : "outline"} aria-pressed={checkSubtree} onClick={toggle}>
          checkSubtree
        </Button>
        <span className="text-sm text-muted-foreground">{checked} rows checked. Check a closed parent, then open it.</span>
      </div>
      <DataGrid
        enableRowDelete
        // The grid reads checkSubtree once at mount, so the key remounts it with no checks.
        key={String(checkSubtree)}
        aria-label="Tasks"
        className="h-[280px] w-full"
        defaultData={tasks}
        columns={columns}
        getRowId={(row) => row.id}
        tree={treeData}
        getParentId={(row) => row.parentId}
        rowMarkers="checkbox"
        checkSubtree={checkSubtree}
        onSelectionChange={(next) => setChecked(next.rowIds.length)}
      />
    </div>
  );
}
