import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { defineColumns, DataGrid, type DataGridApi } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import { treeData } from "../tree-data";
import "@/app/global.css";

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = [
  { id: "a", parent: null, name: "Alpha" },
  { id: "a1", parent: "a", name: "Apple" },
  { id: "a2", parent: "a", name: "Avocado" },
  { id: "b", parent: null, name: "Beta" },
];
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 150 }] as const);

const checkboxAt = (i: number) => [...document.querySelectorAll<HTMLElement>(gridAttrSelector("markerCell"))][i]!.querySelector<HTMLElement>('[role="checkbox"]')!;

describe("the row marker under checkSubtree", () => {
  it("a parent with one unchecked child shows aria-checked=mixed; a click on it checks the subtree", async () => {
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(
      <main style={{ height: 300 }}>
        <DataGrid ref={apiRef} aria-label="Tasks" data={rows} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} rowMarkers="checkbox" checkSubtree />
      </main>,
    );
    await expect.poll(() => apiRef.current).not.toBeNull();
    apiRef.current!.actions.setRowChecked("a", true);
    apiRef.current!.actions.setRowChecked("a2", false);
    await expect.poll(() => checkboxAt(0).getAttribute("aria-checked")).toBe("mixed");
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await userEvent.click(checkboxAt(0));
    await expect.poll(() => apiRef.current!.getSelectedRows()).toMatchObject({ mode: "ids", ids: ["a", "a1", "a2"] });
    expect(checkboxAt(0).getAttribute("aria-checked")).toBe("true");
  });
});
