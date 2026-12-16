import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DataGrid, DataGridProvider, DataGridRoot, DataGridBody, DataGridHeader, type ColumnDef } from "./data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";

type Row = { id: string; name: string; age: number };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age" },
];

afterEach(cleanup);

it.each([
  ["over two rows", [{ id: "a", name: "Ann", age: 3 }, { id: "b", name: "Bo", age: 4 }]],
  ["in place of rows", []],
] as const)("the error bar %s is the row after the header, one cell across every column", (_case, data) => {
  render(
    <DataGridProvider data={data} columns={columns} getRowId={(row) => row.id}>
      <DataGridRoot aria-label="People" error={new Error("offline")}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
  const grid = document.querySelector('[role="grid"]')!;
  const alert = grid.querySelector('[role="alert"][data-grid-error-state]')!;
  const cell = alert.parentElement!;
  const row = cell.parentElement!;
  expect(cell.getAttribute("role")).toBe("gridcell");
  expect(cell.getAttribute("aria-colspan")).toBe("2");
  expect(row.getAttribute("role")).toBe("row");
  expect(row.getAttribute("aria-rowindex")).toBe("2");
  expect(grid.getAttribute("aria-rowcount")).toBe(String(1 + data.length + 1));
  const dataRowIndices = [...grid.querySelectorAll("[role='row'][data-grid-row-index]")].map((r) => r.getAttribute("aria-rowindex"));
  expect(dataRowIndices).toEqual(data.map((_, i) => String(3 + i)));
});

it("leaves aria-rowcount at the header and data rows without an error", () => {
  render(
    <DataGridProvider data={[{ id: "a", name: "Ann", age: 3 }]} columns={columns} getRowId={(row) => row.id}>
      <DataGridRoot aria-label="People" />
    </DataGridProvider>,
  );
  expect(document.querySelector('[role="grid"]')?.getAttribute("aria-rowcount")).toBe("2");
});

it("gives a custom errorState the place of the bar without its tint, border, or padding", () => {
  render(
    <DataGridProvider data={[{ id: "a", name: "Ann", age: 3 }]} columns={columns} getRowId={(row) => row.id}>
      <DataGridRoot aria-label="People" error={new Error("offline")} errorState={<span>Offline</span>} />
    </DataGridProvider>,
  );
  const alert = document.querySelector<HTMLElement>("[data-grid-error-state]")!;
  expect(alert.textContent).toBe("Offline");
  expect(alert.className).not.toMatch(/destructive|border|px-/);
});

it("puts the error bar row between the pinned-top rows and the data rows, as it is painted", () => {
  function Grid() {
    const pinned = useDataGridPinnedRows({ topRows: [{ id: "top", name: "First", age: 0 }], bottomRows: [{ id: "bottom", name: "Last", age: 0 }] });
    const data = [{ id: "a", name: "Ann", age: 3 }, { id: "b", name: "Bo", age: 4 }];
    return <DataGrid aria-label="People" data={data} columns={columns} getRowId={(row) => row.id} plugins={[pinned.plugin]} error={new Error("offline")} />;
  }
  render(<Grid />);
  const grid = document.querySelector('[role="grid"]')!;
  const indexOf = (text: string) => [...grid.querySelectorAll('[role="row"]')].find((row) => row.textContent?.startsWith(text))?.getAttribute("aria-rowindex");
  expect([indexOf("First"), indexOf("Could not load rows."), indexOf("Ann"), indexOf("Bo"), indexOf("Last")]).toEqual(["2", "3", "4", "5", "6"]);
  expect(grid.getAttribute("aria-rowcount")).toBe("6");
});
