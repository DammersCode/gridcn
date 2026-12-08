import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, useDataGridCellEditingError, useDataGridCellState, type ColumnDef } from "../data-grid";
import { resetWarnDevOnce } from "../is-dev";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [
  { id: "a", name: "A" },
  { id: "b", name: "B" },
];

afterEach(cleanup);

function Cell({ row }: { row: number }) {
  useDataGridCellState({ row, col: 0 });
  useDataGridCellEditingError({ row, col: 0 });
  return null;
}

describe("per-cell store hooks", () => {
  it("warn once in development that each is deprecated, however many cells call them", () => {
    resetWarnDevOnce();
    const warn = console.warn;
    const texts: string[] = [];
    console.warn = (text: unknown) => void texts.push(String(text));
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r: Row) => r.id}>
        <Cell row={0} />
        <Cell row={1} />
      </DataGridProvider>,
    );
    console.warn = warn;
    expect(texts.filter((text) => text.includes("`useDataGridCellState` is deprecated"))).toHaveLength(1);
    expect(texts.filter((text) => text.includes("`useDataGridCellEditingError` is deprecated"))).toHaveLength(1);
  });
});
