import { trackRenders } from "./render-counter.test-helper";
import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import "@/app/global.css";

type Row = { id: string; parent: string | null; name: string; qty: number };

const ROOTS = 8;
const CHILDREN = 3;
const data: Row[] = Array.from({ length: ROOTS }, (_, root) => [
  { id: `r${root}`, parent: null, name: `Root ${root}`, qty: root },
  ...Array.from({ length: CHILDREN }, (_, child) => ({ id: `r${root}c${child}`, parent: `r${root}`, name: `Child ${root}.${child}`, qty: child })),
]).flat();

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 100 },
] as const);

const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const treeCell = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')].find((cell) => cell.textContent === name)!;

describe("render counts of a tree", () => {
  it("re-render only the toggled row and mount its children; a move re-renders the two rows it touches", async () => {
    const tracker = trackRenders();
    const screen = await render(<DataGrid data={data} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} className="h-[480px]" aria-label="Tree" />);
    await expect.poll(() => document.querySelectorAll('[role="row"][aria-level]').length).toBe(ROOTS);
    await frames();

    tracker.reset();
    treeCell(`Root ${ROOTS - 1}`).querySelector<HTMLElement>("[data-grid-tree-toggle]")!.click();
    await expect.poll(() => document.querySelectorAll('[role="row"][aria-level="2"]').length).toBe(CHILDREN);
    await frames();
    expect(tracker.count("DataGridRow")).toBe(1 + CHILDREN);
    expect(tracker.count("DataGridTreeLead")).toBe(1 + CHILDREN);

    await userEvent.click(treeCell("Root 0").querySelector(":scope > span:not([data-grid-tree-lead])")!);
    await frames();
    tracker.reset();
    await userEvent.keyboard("{ArrowDown}");
    await frames();
    expect(tracker.count("DataGridRow")).toBe(2);
    expect(tracker.count("DataGridTreeLead")).toBeLessThanOrEqual(2);
    await screen.unmount();
  });
});
