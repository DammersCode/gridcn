import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider, type CellRenderProps, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType, type DateTimeOptions } from "../data-grid-date-time";

afterEach(cleanup);

type Row = { id: string; at: Date | string };
const rows: Row[] = [{ id: "1", at: new Date("2026-11-27T13:30:00.000Z") }];
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "at", header: "At", accessorKey: "at", type: "dateTime" }];
const Cell = dateTimeCellType.Cell as (props: CellRenderProps<Row, unknown, DateTimeOptions>) => React.ReactNode;

const grid = (options: DateTimeOptions | undefined, value: Date | string = rows[0]!.at) => (
  <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} cellTypes={{ dateTime: dateTimeCellType }}>
    <Cell value={value} row={rows[0]!} rowId="1" columnId="at" viewRowIndex={0} options={options} column={columns[0]!} isActive={false} />
  </DataGridProvider>
);

describe("the Date-in-a-string-column warning", () => {
  it("stays silent for a Date under valueType date and for ISO text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(grid({ valueType: "date" }));
    render(grid({}, "2026-11-27T13:30:00.000Z"));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("warns once per grid, also when the column options are a new object each render", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = render(grid({}));
    first.rerender(grid({}));
    first.rerender(grid(undefined));
    expect(warn).toHaveBeenCalledTimes(1);
    render(grid({}));
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1]![0]).toContain('valueType: "date"');
    warn.mockRestore();
  });
});
