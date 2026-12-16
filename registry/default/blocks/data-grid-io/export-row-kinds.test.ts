import { describe, expect, it } from "vitest";
import { createDataGridStore } from "@/registry/default/blocks/data-grid/store/create-store";
import type { InternalSyncProps } from "@/registry/default/blocks/data-grid/store/types";
import { buildExportRows } from "./export-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = [
  { id: "p1", parent: null, name: "Project 1" },
  { id: "c1", parent: "p1", name: "Module 1" },
  { id: "g1", parent: "c1", name: "File 1" },
  { id: "c2", parent: "p1", name: "Module 2" },
  { id: "p2", parent: null, name: "Project 2" },
];

function stateOf(props: Record<string, unknown> = {}) {
  const store = createDataGridStore({
    columns: [{ id: "name", header: "Name", accessorKey: "name", type: "text" }],
    defaultData: rows,
    getRowId: (row: Row) => row.id,
    ...props,
  } as unknown as InternalSyncProps);
  return store.getState();
}

const names = (out: string[][]) => out.map(([name]) => name);

describe("export and print rows of a tree, variable row heights, and detail rows", () => {
  it("writes every tree row in tree order without an indent, also under closed parents, and only the shown rows for the page scope", () => {
    const state = stateOf({ tree: treeData, getParentId: (row: Row) => row.parent });
    expect(names(buildExportRows(state, "view"))).toEqual(["Project 1", "Module 1", "File 1", "Module 2", "Project 2"]);
    expect(names(buildExportRows(state, "view", { text: "display" }))).toEqual(["Project 1", "Module 1", "File 1", "Module 2", "Project 2"]);
    expect(names(buildExportRows(state, "page"))).toEqual(["Project 1", "Project 2"]);
  });

  it("writes the same rows with getRowHeight and open detail rows as without them", () => {
    const plain = buildExportRows(stateOf(), "view", { text: "display" });
    const state = stateOf({ getRowHeight: (_row: Row, i: number) => 30 + i * 10, detail: detailRows, renderDetail: () => null, defaultDetailExpanded: { mode: "expanded", ids: [] } });
    expect(state.rowGeometry.uniform).toBeNull();
    expect(buildExportRows(state, "view", { text: "display" })).toEqual(plain);
    expect(buildExportRows(state, "page")).toEqual(plain);
  });
});
