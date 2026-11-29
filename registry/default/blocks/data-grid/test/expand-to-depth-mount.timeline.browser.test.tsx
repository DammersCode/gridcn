import { createRef, useLayoutEffect, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { DataGrid, defineColumns, type DataGridApi } from "../data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import "@/app/global.css";

type Row = { id: string; parent: string | null; name: string };

const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 }] as const);
const data: Row[] = Array.from({ length: 5 }, (_, p) => [{ id: `p${p}`, parent: null, name: `P${p}` }, ...[0, 1, 2].map((c) => ({ id: `p${p}c${c}`, parent: `p${p}`, name: `C${p}.${c}` }))]).flat();

function OpenOnLoad({ api }: { api: RefObject<DataGridApi<Row> | null> }) {
  useLayoutEffect(() => {
    api.current?.actions.expandToDepth(1);
  }, [api]);
  return <DataGrid ref={api} columns={columns} data={data} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} className="h-100 w-150" aria-label="Tree" />;
}

const childRows = () => document.querySelectorAll('[role="treegrid"] [role="row"][aria-level="2"]').length;
const treeRows = () => document.querySelectorAll('[role="treegrid"] [role="row"][aria-level]').length;

const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const savedActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
afterEach(() => {
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = savedActEnvironment;
});

describe("expandToDepth called in a layout effect after mount", () => {
  it("paints no frame with the parents closed", async () => {
    // act() would flush the effect before any frame; a real app mounts without it.
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    const host = document.createElement("div");
    document.body.append(host);
    const frames: Array<{ rows: number; children: number }> = [];
    let recording = true;
    const sample = () => {
      if (treeRows() > 0) frames.push({ rows: treeRows(), children: childRows() });
      if (recording) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    const root = createRoot(host);
    root.render(<OpenOnLoad api={createRef<DataGridApi<Row>>()} />);
    try {
      await expect.poll(() => frames.length).toBeGreaterThan(5);
      recording = false;
      expect(frames.filter((frame) => frame.children === 0)).toEqual([]);
    } finally {
      recording = false;
      root.unmount();
      host.remove();
    }
  });
});
