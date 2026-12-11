import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef } from "./data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; parent: string | null; name: string; n: number };

const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
  { id: "secret", header: "Secret", accessorKey: "name", type: "text", hidden: true },
];
const data: Row[] = [
  { id: "a", parent: null, name: "Alpha", n: 1 },
  { id: "a1", parent: "a", name: "Apple", n: 2 },
];
const getParentId = (row: Row) => row.parent;
const renderDetail = () => null;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(props: Record<string, unknown>) {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const grid = (next: Record<string, unknown>) => <DataGrid aria-label="Rows" data={data} columns={columns} getRowId={(row: Row) => row.id} {...next} />;
  const view = render(grid(props));
  const columnWarnings = () => warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes("toggle shows in the first visible column"));
  return { columnWarnings, rerender: (next: Record<string, unknown>) => view.rerender(grid(next)) };
}

describe("toggle column warnings", () => {
  it("warns once per grid with the fix when treeToggleColumn names an unknown column", () => {
    const grid = mount({ tree: treeData, getParentId, treeToggleColumn: "nope" });
    grid.rerender({ tree: treeData, getParentId, treeToggleColumn: "nope" });
    expect(grid.columnWarnings()).toEqual(['[data-grid] treeToggleColumn "nope" names no column, so the tree toggle shows in the first visible column. Pass the id of a column.']);
  });

  it("does not warn when a toggle column names a column that is hidden, as the user can show it", () => {
    expect(mount({ tree: treeData, getParentId, treeToggleColumn: "secret", detail: detailRows, renderDetail, detailToggleColumn: "secret" }).columnWarnings()).toEqual([]);
  });

  it("warns once per grid with the fix when detailToggleColumn names an unknown column", () => {
    const grid = mount({ detail: detailRows, renderDetail, detailToggleColumn: "nope" });
    grid.rerender({ detail: detailRows, renderDetail, detailToggleColumn: "other" });
    expect(grid.columnWarnings()).toEqual(['[data-grid] detailToggleColumn "nope" names no column, so the detail toggle shows in the first visible column. Pass the id of a column.']);
  });

  it("does not warn for a visible column or while the feature is off", () => {
    expect(mount({ tree: treeData, getParentId, treeToggleColumn: "n", detail: detailRows, renderDetail, detailToggleColumn: "n" }).columnWarnings()).toEqual([]);
    cleanup();
    expect(mount({ treeToggleColumn: "nope", detailToggleColumn: "nope" }).columnWarnings()).toEqual([]);
    cleanup();
    expect(mount({ tree: treeData, getParentId, groupBy: ["name"], treeToggleColumn: "nope" }).columnWarnings()).toEqual([]);
  });

  it("does not warn under pivot, which shows no detail row", () => {
    expect(mount({ detail: detailRows, renderDetail, detailToggleColumn: "n", groupBy: ["name"], pivot: { columnIds: ["n"] } }).columnWarnings()).toEqual([]);
  });
});

describe("rowHeight warning", () => {
  const rowHeightWarnings = () => vi.mocked(console.warn).mock.calls.map(([message]) => String(message)).filter((message) => message.includes("rowHeight"));

  it("warns once per grid and lays the rows out at the density height for a rowHeight that is not a finite number >= 1", () => {
    const grid = mount({ rowHeight: Number.NaN, density: "compact" });
    grid.rerender({ rowHeight: 0, density: "compact" });
    expect(rowHeightWarnings()).toEqual(["[data-grid] rowHeight NaN is not a finite number >= 1, so the rows take the density height of 28px. Pass a finite number >= 1."]);
    expect(document.querySelector<HTMLElement>("[style*='--grid-row-height']")?.style.getPropertyValue("--grid-row-height")).toBe("28px");
  });

  it("does not warn for a usable rowHeight", () => {
    mount({ rowHeight: 40 });
    expect(rowHeightWarnings()).toEqual([]);
  });
});

describe("density warning", () => {
  const densityWarnings = () => vi.mocked(console.warn).mock.calls.map(([message]) => String(message)).filter((message) => message.includes("density"));

  it("warns once per grid for a density that is not a preset", () => {
    const grid = mount({ density: "dense" });
    grid.rerender({ density: "dense" });
    expect(densityWarnings()).toEqual(['[data-grid] density "dense" is not "compact", "default", or "comfortable", so the grid uses the default heights.']);
  });

  it("does not warn for a preset or no density", () => {
    mount({ density: "compact" });
    mount({});
    expect(densityWarnings()).toEqual([]);
  });
});

describe("unnamed grid warning", () => {
  it("says the grid has only the default name, since the root always gets labels.grid.gridName", () => {
    mount({ "aria-label": undefined });
    const messages = vi.mocked(console.warn).mock.calls.map(([message]) => String(message));
    expect(messages).toContain("[data-grid] The grid has only the default accessible name. Set aria-label or aria-labelledby on the grid.");
  });
});
