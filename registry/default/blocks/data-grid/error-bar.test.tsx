import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "./data-grid";

type Row = { id: string; name: string; age: number };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age" },
];

afterEach(cleanup);

it.each([
  ["over two rows", [{ id: "a", name: "Ann", age: 3 }, { id: "b", name: "Bo", age: 4 }]],
  ["in place of rows", []],
] as const)("the error bar %s is the grid's last row, one cell across every column", (_case, data) => {
  render(
    <DataGridProvider data={data} columns={columns} getRowId={(row) => row.id}>
      <DataGridRoot aria-label="People" error={new Error("offline")} />
    </DataGridProvider>,
  );
  const grid = document.querySelector('[role="grid"]')!;
  const alert = grid.querySelector('[role="alert"][data-grid-error-state]')!;
  const cell = alert.parentElement!;
  const row = cell.parentElement!;
  expect(cell.getAttribute("role")).toBe("gridcell");
  expect(cell.getAttribute("aria-colspan")).toBe("2");
  expect(row.getAttribute("role")).toBe("row");
  // a header row and the data rows come first
  expect(row.getAttribute("aria-rowindex")).toBe(String(1 + data.length + 1));
  expect(grid.getAttribute("aria-rowcount")).toBe(String(1 + data.length + 1));
});

it("leaves aria-rowcount at the header and data rows without an error", () => {
  render(
    <DataGridProvider data={[{ id: "a", name: "Ann", age: 3 }]} columns={columns} getRowId={(row) => row.id}>
      <DataGridRoot aria-label="People" />
    </DataGridProvider>,
  );
  expect(document.querySelector('[role="grid"]')?.getAttribute("aria-rowcount")).toBe("2");
});
