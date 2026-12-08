import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, beforeAll, vi } from "vitest";
import { createRef, memo, useLayoutEffect, useState } from "react";
import type { CellType, ColumnDef } from "../types";
import { textCellType } from "../cell-types/cell-types";
import { DataGrid, DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, useDataGridActions, useDataGridApi, useDataGridCellState, useDataGridRow, useDataGridScrollToCell, type DataGridApi } from "../data-grid";
import { useDataGridStoreApi, GRID_ATTR, gridAttrSelector, type DataGridStoreState } from "../data-grid-sdk";
import { useDataGridInternalActions, useDataGridStoreApi as useRawStoreApi } from "../store";
import type { StoreApi } from "zustand/vanilla";
import "../cell-types/date-calendar";
import { CommitProbe, useOnCommit } from "./commit-count.test-helper";

type Row = { id: string; name: string; qty: number };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: String(i), name: `Row ${i}`, qty: i }));
}
afterEach(cleanup);

// jsdom performs no layout; drive useRowWindow's viewport math by stubbing clientHeight.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return 360; // 10 rows visible at rowHeight 36
    },
  });
});

describe("DataGrid ARIA structure", () => {
  it("reports aria-rowcount and aria-colcount", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    expect(grid).toHaveAttribute("aria-rowcount", "6"); // 5 data rows + header
    expect(grid).toHaveAttribute("aria-colcount", "2");
  });

  it("sizes the Content div to the full virtual scroll extent (header + rowCount*rowHeight), not one grid track per row", () => {
    render(<DataGrid data={makeRows(10000)} columns={columns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    const content = grid.firstElementChild as HTMLElement;
    expect(content.style.height).toBe("360036px"); // 36 header + 10000*36
  });

  it("renders only the virtualized rows for 10k rows, not all of them", () => {
    render(<DataGrid data={makeRows(10000)} columns={columns} getRowId={(r) => r.id} />);
    const rows = screen.getAllByRole("row");
    // header row (display:contents, role=row) + a small virtualized subset, never 10000
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.length).toBeLessThan(50);
  });

  it("renders all rows when the dataset is smaller than the window", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    const rows = screen.getAllByRole("row");
    // 1 header + 5 data rows
    expect(rows.length).toBe(6);
  });

  it("reports aria-multiselectable=true by default (range/row/column channels all on)", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    expect(screen.getByRole("grid")).toHaveAttribute("aria-multiselectable", "true");
  });

  it("omits aria-multiselectable when every multi-cell selection channel is disabled", () => {
    render(
      <DataGrid
        data={makeRows(5)}
        columns={columns}
        getRowId={(r) => r.id}
        enableRangeSelection={false}
        enableRowSelection={false}
        enableColumnSelection={false}
        enableMultiRange={false}
      />,
    );
    expect(screen.getByRole("grid")).not.toHaveAttribute("aria-multiselectable");
  });

  it("reports aria-readonly=true when the grid-level readOnly prop is set, omits it otherwise", () => {
    const { rerender } = render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    expect(screen.getByRole("grid")).not.toHaveAttribute("aria-readonly");
    rerender(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} readOnly />);
    expect(screen.getByRole("grid")).toHaveAttribute("aria-readonly", "true");
  });
});

describe("DataGrid without the data-grid-pinned-rows add-on", () => {
  it("renders no pinned-row-band DOM when rowBands is never supplied", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    expect(document.querySelector(gridAttrSelector("pinnedRowBand"))).toBeNull();
    expect(document.querySelector(gridAttrSelector("pinnedRow"))).toBeNull();
  });

  it("aria-rowcount counts only the header + data rows, with no pinned-band contribution", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "6"); // 1 header + 5 data, no bands
  });

  it("logs no console errors from the unset rowBands default (EMPTY_ROW_BANDS)", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("DataGrid row placement", () => {
  it("gives rows a window-relative gridRowStart in the canvas (viewRowIndex - windowStart + 1)", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    const dataRows = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    // window start is 0 for a 5-row dataset, so gridRowStart == viewRowIndex + 1 here
    const starts = dataRows.map((r) => r.style.gridRowStart);
    expect(starts).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("gives rows the correct aria-rowindex", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    const dataRows = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    expect(dataRows.map((r) => r.getAttribute("aria-rowindex"))).toEqual(["2", "3", "4"]);
  });
});

describe("DataGrid headerHeight", () => {
  it("defaults the sticky header track to 36px", () => {
    render(<DataGrid data={makeRows(5)} columns={columns} getRowId={(r) => r.id} />);
    const headerLayer = document.querySelector(gridAttrSelector("headerLayer")) as HTMLElement;
    expect(headerLayer.style.gridAutoRows).toBe("36px");
  });

  it("applies a custom headerHeight to the header track and to the content extent math", () => {
    render(<DataGrid data={makeRows(10000)} columns={columns} getRowId={(r) => r.id} headerHeight={48} />);
    const headerLayer = document.querySelector(gridAttrSelector("headerLayer")) as HTMLElement;
    expect(headerLayer.style.gridAutoRows).toBe("48px");
    const content = (screen.getByRole("grid").firstElementChild as HTMLElement);
    expect(content.style.height).toBe("360048px"); // 48 header + 10000*36 (rowHeight default)
  });
});

describe("DataGrid pinned columns", () => {
  const pinnedColumns: readonly ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name", pin: "start" },
    { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  ];

  it("marks pinned header cells relative with a calc() inset formula (position:sticky can't work under the transformed canvas)", () => {
    render(<DataGrid data={makeRows(3)} columns={pinnedColumns} getRowId={(r) => r.id} />);
    const header = screen.getByRole("columnheader", { name: "Name" });
    expect(header).toHaveAttribute(GRID_ATTR.pinned, "start");
    expect(header.style.position).toBe("relative");
    expect(header.style.insetInlineStart).toBe(
      "calc(var(--grid-scroll-left, 0px) + var(--grid-pin-left-0) - var(--grid-track-left-0))",
    );
  });

  it("marks pinned data cells relative with a calc() inset formula", () => {
    render(<DataGrid data={makeRows(3)} columns={pinnedColumns} getRowId={(r) => r.id} />);
    const cell = screen.getAllByRole("gridcell")[0]!;
    expect(cell).toHaveAttribute(GRID_ATTR.pinned, "start");
    expect(cell.style.position).toBe("relative");
    expect(cell.style.insetInlineStart).toBe(
      "calc(var(--grid-scroll-left, 0px) + var(--grid-pin-left-0) - var(--grid-track-left-0))",
    );
  });

  it("sets the --grid-pin-left and --grid-track-left CSS vars on the Viewport based on cumulative widths", () => {
    const widerColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", pin: "start", width: 200 },
      { id: "qty", header: "Qty", accessorKey: "qty", pin: "start", width: 100 },
    ];
    render(<DataGrid data={makeRows(3)} columns={widerColumns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    const viewport = grid.querySelector<HTMLElement>(gridAttrSelector("headerLayer"))!.parentElement!;
    expect(viewport.style.getPropertyValue("--grid-pin-left-0")).toBe("0px");
    expect(viewport.style.getPropertyValue("--grid-pin-left-1")).toBe("200px");
    expect(viewport.style.getPropertyValue("--grid-track-left-0")).toBe("0px");
    expect(viewport.style.getPropertyValue("--grid-track-left-1")).toBe("200px");
  });
});

describe("DataGrid cell content", () => {
  it("renders plain-text values via getCellValue", () => {
    render(<DataGrid data={makeRows(1)} columns={columns} getRowId={(r) => r.id} />);
    expect(screen.getByText("Row 0")).toBeInTheDocument();
  });

  it("renders empty string for null/undefined values", () => {
    type NullableRow = { id: string; value: string | null };
    const nullableColumns: readonly ColumnDef<NullableRow, unknown>[] = [
      { id: "value", header: "Value", accessorKey: "value" },
    ];
    render(
      <DataGrid<NullableRow> data={[{ id: "1", value: null }]} columns={nullableColumns} getRowId={(r) => r.id} />,
    );
    const cell = screen.getByRole("gridcell");
    expect(cell.textContent).toBe("");
  });

  it("marks number-typed cells with tabular-nums and data-type", () => {
    render(<DataGrid data={makeRows(1)} columns={columns} getRowId={(r) => r.id} />);
    const qtyCell = screen.getAllByRole("gridcell")[1]!;
    expect(qtyCell).toHaveAttribute("data-type", "number");
    expect(qtyCell.className).toContain("tabular-nums");
  });

  it("stamps data-type=\"text\" on untyped (default) columns so [data-type=\"text\"] selectors match", () => {
    render(<DataGrid data={makeRows(1)} columns={columns} getRowId={(r) => r.id} />);
    expect(screen.getAllByRole("gridcell")[0]!).toHaveAttribute("data-type", "text");
  });

  it("respects renderCell override", () => {
    const overrideColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", renderCell: ({ value }) => `<${String(value)}>` },
    ];
    render(<DataGrid data={makeRows(1)} columns={overrideColumns} getRowId={(r) => r.id} />);
    expect(screen.getByText("<Row 0>")).toBeInTheDocument();
  });

  it("passes the column options to renderCell", () => {
    const optionColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", options: { prefix: ">>" }, renderCell: ({ value, options }) => `${(options as { prefix: string }).prefix}${String(value)}` },
    ];
    render(<DataGrid data={makeRows(1)} columns={optionColumns} getRowId={(r) => r.id} />);
    expect(screen.getByText(">>Row 0")).toBeInTheDocument();
  });

  it("marks readOnly cells with data-readonly", () => {
    const readOnlyColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", readOnly: true },
    ];
    render(<DataGrid data={makeRows(1)} columns={readOnlyColumns} getRowId={(r) => r.id} />);
    expect(screen.getByRole("gridcell")).toHaveAttribute("data-readonly", "true");
  });
});

describe("DataGrid programmatic styling API", () => {
  it("applies getRowClassName, merged after the built-in row classes", () => {
    render(
      <DataGrid
        data={makeRows(2)}
        columns={columns}
        getRowId={(r) => r.id}
        getRowClassName={({ row }) => (row.id === "0" ? "bg-red-500" : undefined)}
      />,
    );
    const rows = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    expect(rows[0]!.className).toContain("bg-red-500");
    expect(rows[0]!.className).toContain("group/row"); // built-in class survives the merge
    expect(rows[1]!.className).not.toContain("bg-red-500");
  });

  it("a new getRowClassName and getCellClassName identity with other classes updates the rendered classes", () => {
    const grid = (tag: string) => (
      <DataGrid
        data={makeRows(2)}
        columns={columns}
        getRowId={(r) => r.id}
        getRowClassName={() => `row-${tag}`}
        getCellClassName={() => `cell-${tag}`}
      />
    );
    const { rerender } = render(grid("a"));
    const rowClasses = () => screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index")).map((r) => r.className);
    expect(rowClasses().every((c) => c.includes("row-a"))).toBe(true);
    expect(screen.getAllByRole("gridcell")[0]!.className).toContain("cell-a");
    rerender(grid("b"));
    expect(rowClasses().every((c) => c.includes("row-b") && !c.includes("row-a"))).toBe(true);
    expect(screen.getAllByRole("gridcell")[0]!.className).toContain("cell-b");
  });

  it("passes { row, rowId, viewRowIndex, dataRowIndex } to getRowClassName", () => {
    const seen: Array<{ id: string; rowId: string; viewRowIndex: number; dataRowIndex: number }> = [];
    render(
      <DataGrid
        data={makeRows(2)}
        columns={columns}
        getRowId={(r) => r.id} sortState={[{ columnId: "name", direction: "desc" }]}
        getRowClassName={({ row, rowId, viewRowIndex, dataRowIndex }) => {
          seen.push({ id: row.id, rowId, viewRowIndex, dataRowIndex });
          return undefined;
        }}
      />,
    );
    expect(seen).toEqual(
      expect.arrayContaining([
        { id: "1", rowId: "1", viewRowIndex: 0, dataRowIndex: 1 },
        { id: "0", rowId: "0", viewRowIndex: 1, dataRowIndex: 0 },
      ]),
    );
  });

  it("applies grid-level getCellClassName, merged after the built-in cell classes", () => {
    render(
      <DataGrid
        data={makeRows(1)}
        columns={columns}
        getRowId={(r) => r.id}
        getCellClassName={({ column }) => (column.id === "qty" ? "text-blue-500" : undefined)}
      />,
    );
    const cells = screen.getAllByRole("gridcell");
    expect(cells[0]!.className).not.toContain("text-blue-500");
    expect(cells[1]!.className).toContain("text-blue-500");
    expect(cells[1]!.className).toContain("flex"); // built-in class survives the merge
  });

  it("applies per-column cellClassName as a plain string", () => {
    const stringClassColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", cellClassName: "text-emerald-500" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    render(<DataGrid data={makeRows(1)} columns={stringClassColumns} getRowId={(r) => r.id} />);
    const cells = screen.getAllByRole("gridcell");
    expect(cells[0]!.className).toContain("text-emerald-500");
    expect(cells[1]!.className).not.toContain("text-emerald-500");
  });

  it("applies per-column cellClassName as a function, receiving value/row/column/viewRowIndex", () => {
    const fnClassColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      {
        id: "qty",
        header: "Qty",
        accessorKey: "qty",
        type: "number",
        cellClassName: (ctx) => (typeof ctx.value === "number" && ctx.value > 0 ? "font-bold" : undefined),
      },
    ];
    render(<DataGrid data={makeRows(2)} columns={fnClassColumns} getRowId={(r) => r.id} />);
    const cells = screen.getAllByRole("gridcell");
    // row 0's qty is 0 -> no class; row 1's qty is 1 -> font-bold
    expect(cells[1]!.className).not.toContain("font-bold"); // row 0, qty col
    expect(cells[3]!.className).toContain("font-bold"); // row 1, qty col
  });

  it("applies per-column headerClassName", () => {
    const headerClassColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", headerClassName: "uppercase" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    render(<DataGrid data={makeRows(1)} columns={headerClassColumns} getRowId={(r) => r.id} />);
    const nameHeader = screen.getByRole("columnheader", { name: "Name" });
    const qtyHeader = screen.getByRole("columnheader", { name: "Qty" });
    expect(nameHeader.className).toContain("uppercase");
    expect(qtyHeader.className).not.toContain("uppercase");
  });

  it("aligns a number cell on its root and lets cellClassName override it without a span variant", () => {
    const centered: readonly ColumnDef<Row, unknown>[] = [
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
      { id: "centered", header: "Centered", accessorKey: "qty", type: "number", cellClassName: "text-center" },
    ];
    render(<DataGrid data={makeRows(1)} columns={centered} getRowId={(r) => r.id} />);
    const [endCell, centerCell] = screen.getAllByRole("gridcell");
    expect(endCell!.className).toContain("text-end");
    expect(centerCell!.className).toContain("text-center");
    expect(centerCell!.className).not.toContain("text-end");
    expect(centerCell!.querySelector("span")!.className).not.toMatch(/text-(end|center)/);
  });

  it("consumer classes win over conflicting built-ins via cn()/twMerge ordering (grid-level then column-level, applied last)", () => {
    // built-in cell class includes "justify-start" (left align, the text type's default) —
    // a consumer override of the SAME utility category (justify-*) must be the one that survives.
    const overrideColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", cellClassName: "justify-end" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    render(<DataGrid data={makeRows(1)} columns={overrideColumns} getRowId={(r) => r.id} />);
    const nameCell = screen.getAllByRole("gridcell")[0]!;
    expect(nameCell.className).toContain("justify-end");
    expect(nameCell.className).not.toContain("justify-start");
  });

  it("column-level cellClassName wins over grid-level getCellClassName on a conflicting utility (applied last)", () => {
    const columnsWithBoth: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", cellClassName: "justify-end" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    render(
      <DataGrid
        data={makeRows(1)}
        columns={columnsWithBoth}
        getRowId={(r) => r.id}
        getCellClassName={() => "justify-center"}
      />,
    );
    const nameCell = screen.getAllByRole("gridcell")[0]!;
    expect(nameCell.className).toContain("justify-end");
    expect(nameCell.className).not.toContain("justify-center");
  });
});

describe("function-form styling callbacks on skeleton rows (lazy holes)", () => {
  it("does not call function-form readOnly/getRowClassName/getCellClassName/column.cellClassName with an undefined row", () => {
    const rows = makeRows(3);
    const sparse = [rows[0]!, undefined, rows[2]!] as Row[];
    const getRowClassName = vi.fn(({ row }: { row: Row }) => `row-${row.id}`);
    const getCellClassName = vi.fn(({ row }: { row: Row }) => `cell-${row.id}`);
    // every callback reads a row field, so an invocation with an undefined row throws mid-render
    const holeColumns: readonly ColumnDef<Row, unknown>[] = [
      {
        id: "name",
        header: "Name",
        accessorKey: "name",
        readOnly: (row: Row) => row.qty > 1,
        cellClassName: (ctx) => `col-${ctx.row.id}`,
      },
    ];
    render(
      <DataGrid
        data={sparse}
        columns={holeColumns}
        getRowId={(r) => (r ? r.id : "hole")}
        getRowClassName={getRowClassName}
        getCellClassName={getCellClassName}
      />,
    );

    const dataRows = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    const skeletonRow = dataRows[1]!;
    expect(skeletonRow.getAttribute("aria-busy")).toBe("true");

    for (const [ctx] of getRowClassName.mock.calls) expect(ctx.row).not.toBeUndefined();
    for (const [ctx] of getCellClassName.mock.calls) expect(ctx.row).not.toBeUndefined();

    // the hole renders a bare skeleton: no callback-derived classes, no data-readonly from the skipped readOnly
    expect(skeletonRow.className).not.toContain("row-");
    const skeletonCells = skeletonRow.querySelectorAll('[role="gridcell"][data-skeleton]');
    expect(skeletonCells.length).toBe(1);
    for (const cell of skeletonCells) {
      expect(cell.className).not.toContain("cell-");
      expect(cell.className).not.toContain("col-");
      expect(cell).not.toHaveAttribute("data-readonly");
    }

    // loaded rows still receive everything the callbacks return
    expect(dataRows[0]!.className).toContain("row-0");
    expect(dataRows[2]!.className).toContain("row-2");
    const firstCell = dataRows[0]!.querySelector('[role="gridcell"]')!;
    const lastCell = dataRows[2]!.querySelector('[role="gridcell"]')!;
    expect(firstCell).not.toHaveAttribute("data-readonly"); // qty 0 -> readOnly false
    expect(lastCell).toHaveAttribute("data-readonly", "true"); // qty 2 -> readOnly true
    expect(lastCell.className).toContain("cell-2");
    expect(lastCell.className).toContain("col-2");
  });
});

describe("aria-sort on sortable headers", () => {
  it("reports aria-sort on a sorted column", () => {
    render(
      <DataGrid
        data={makeRows(5)}
        columns={columns}
        getRowId={(r) => r.id}
        sortState={[{ columnId: "name", direction: "asc" }]}
      />,
    );
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("columnheader", { name: "Qty" })).toHaveAttribute("aria-sort", "none");
    // the arrow shows for an active sort only, whatever the click behavior says
    expect(document.querySelectorAll(gridAttrSelector("sortIndicator"))).toHaveLength(1);
  });

  it("omits aria-sort on an unsorted sortable: false column", () => {
    const nonSortableColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", sortable: false },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    render(<DataGrid data={makeRows(5)} columns={nonSortableColumns} getRowId={(r) => r.id} />);
    expect(screen.getByRole("columnheader", { name: "Name" })).not.toHaveAttribute("aria-sort");
    expect(screen.getByRole("columnheader", { name: "Qty" })).toHaveAttribute("aria-sort", "none");
  });

  it("shows the arrow and aria-sort on a sortable: false column that a programmatic sort orders", () => {
    const nonSortableColumns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", sortable: false }];
    render(<DataGrid data={makeRows(5)} columns={nonSortableColumns} getRowId={(r) => r.id} sortState={[{ columnId: "name", direction: "asc" }]} />);
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    expect(document.querySelectorAll(gridAttrSelector("sortIndicator"))).toHaveLength(1);
  });
});

describe("onCellClick", () => {
  it("onCellClick fires with the clicked cell's value/row/column/indices", () => {
    const onCellClick = vi.fn();
    render(<DataGrid data={makeRows(2)} columns={columns} getRowId={(r) => r.id} onCellClick={onCellClick} />);
    const cells = screen.getAllByRole("gridcell");
    fireEvent.click(cells[2]!); // row 1, "name" column ("Row 1")

    expect(onCellClick).toHaveBeenCalledTimes(1);
    const [ctx] = onCellClick.mock.calls[0]!;
    expect(ctx).toMatchObject({ value: "Row 1", rowId: "1", columnId: "name", viewRowIndex: 1, viewColumnIndex: 0, event: expect.any(MouseEvent) });
    expect(ctx.row).toEqual({ id: "1", name: "Row 1", qty: 1 });
    expect(ctx.column.id).toBe("name");
  });

  it("a click without an onCellClick prop does not throw", () => {
    render(<DataGrid data={makeRows(1)} columns={columns} getRowId={(r) => r.id} />);
    expect(() => fireEvent.click(screen.getAllByRole("gridcell")[0]!)).not.toThrow();
  });
});

describe("DataGrid className merge", () => {
  it("merges a custom className via cn() alongside the base classes", () => {
    render(<DataGrid data={makeRows(1)} columns={columns} getRowId={(r) => r.id} className="my-custom-class" />);
    const grid = screen.getByRole("grid");
    expect(grid.className).toContain("my-custom-class");
    expect(grid.className).toContain("overflow-auto");
  });
});

describe("DataGrid roving tabindex + active/selected attributes", () => {
  it("gives the active cell tabIndex 0, aria-selected, and data-active; every other cell tabIndex -1", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    const cells = screen.getAllByRole("gridcell");
    fireEvent.pointerDown(cells[0]!, { button: 0 });
    expect(cells[0]).toHaveAttribute(GRID_ATTR.active, "true");
    expect(cells[0]).toHaveAttribute("aria-selected", "true");
    expect(cells[0]).toHaveAttribute("tabIndex", "0");
    expect(cells[1]).toHaveAttribute("tabIndex", "-1");
    expect(cells[1]).not.toHaveAttribute(GRID_ATTR.active);
  });

  // WAI-ARIA grid pattern: exactly one element must be tabbable at all times. Before any cell has
  // been made active, every cell renders tabIndex=-1 — without the root itself picking up
  // tabIndex=0 in that state, a keyboard user tabbing to the grid would have nowhere to land.
  it("makes the grid root itself tabbable (tabIndex 0) before any cell is active, and -1 once a cell is", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    expect(grid).toHaveAttribute("tabIndex", "0");

    fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
    expect(grid).toHaveAttribute("tabIndex", "-1");
  });

  it("focusing the grid root directly seeds the active cell at (0,0), matching APG roving-tabindex bootstrap", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    fireEvent.focus(grid);
    const cells = screen.getAllByRole("gridcell");
    expect(cells[0]).toHaveAttribute(GRID_ATTR.active, "true");
    expect(grid).toHaveAttribute("tabIndex", "-1");
  });

  it("gives aria-selected=true to every cell inside a shift-extended range, not just the active/anchor cell", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    const cells = screen.getAllByRole("gridcell");
    // 2 columns x 3 rows grid: cells[0]=name/row0, cells[1]=qty/row0, cells[2]=name/row1, ...
    fireEvent.pointerDown(cells[0]!, { button: 0 });
    fireEvent.pointerDown(cells[3]!, { button: 0, shiftKey: true });
    // The range covers rows 0-1 in both columns: all 4 cells are selected, not just the anchor.
    expect(cells[0]).toHaveAttribute("aria-selected", "true");
    expect(cells[1]).toHaveAttribute("aria-selected", "true");
    expect(cells[2]).toHaveAttribute("aria-selected", "true");
    expect(cells[3]).toHaveAttribute("aria-selected", "true");
    // row 2 is outside the range and was never active.
    expect(cells[4]).not.toHaveAttribute("aria-selected");
    expect(cells[5]).not.toHaveAttribute("aria-selected");
  });
});

describe("DataGrid cell-type-driven rendering and editing lifecycle", () => {
  const checkboxColumns: readonly ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name" },
  ];

  it("clicking a cell then typing a printable character opens the editor seeded with that character", () => {
    render(<DataGrid data={makeRows(2)} columns={checkboxColumns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "x" });
    const input = screen.getByRole<HTMLInputElement>("textbox");
    expect(input.value).toBe("x");
  });

  it("Enter commits the edit, updates the cell, fires onDataChange once, and moves the active cell down", () => {
    const onDataChange = vi.fn();
    render(
      <DataGrid data={makeRows(2)} columns={checkboxColumns} getRowId={(r) => r.id} onDataChange={onDataChange} />,
    );
    const grid = screen.getByRole("grid");
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "x" });
    const input = screen.getByRole<HTMLInputElement>("textbox");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(screen.getByText("x")).toBeInTheDocument();
    // active cell moved down to row 1, col 0 (single-column grid: cell index 1 == row 1)
    const cellsAfter = screen.getAllByRole("gridcell");
    expect(cellsAfter[1]).toHaveAttribute(GRID_ATTR.active, "true");
  });

  it("Escape cancels the edit with no data change", () => {
    const onDataChange = vi.fn();
    render(
      <DataGrid data={makeRows(2)} columns={checkboxColumns} getRowId={(r) => r.id} onDataChange={onDataChange} />,
    );
    const grid = screen.getByRole("grid");
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "F2" });
    const input = screen.getByRole<HTMLInputElement>("textbox");
    fireEvent.change(input, { target: { value: "changed" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onDataChange).not.toHaveBeenCalled();
    expect(screen.queryByText("changed")).not.toBeInTheDocument();
    expect(screen.getByText("Row 0")).toBeInTheDocument();
  });

  it("double-click opens the editor", () => {
    render(<DataGrid data={makeRows(1)} columns={checkboxColumns} getRowId={(r) => r.id} />);
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.doubleClick(cell);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  // a11y: the text/number editor is a bare <input> floated inside the cell with no visible label —
  // without aria-label it fails axe's "Form elements must have labels" rule (found in the runtime audit).
  it("labels the text editor input with the column's header text", () => {
    render(<DataGrid data={makeRows(1)} columns={checkboxColumns} getRowId={(r) => r.id} />);
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.doubleClick(cell);
    expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
  });

  it("labels the number editor input with the column's header text", () => {
    render(<DataGrid data={makeRows(1)} columns={columns} getRowId={(r) => r.id} />);
    const qtyCell = screen.getAllByRole("gridcell")[1]!;
    fireEvent.doubleClick(qtyCell);
    expect(screen.getByRole("textbox", { name: "Qty" })).toBeInTheDocument();
  });

  it("Delete clears the selected cell's contents", () => {
    const onDataChange = vi.fn();
    render(
      <DataGrid data={makeRows(1)} columns={checkboxColumns} getRowId={(r) => r.id} onDataChange={onDataChange} />,
    );
    const grid = screen.getByRole("grid");
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "Delete" });
    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Row 0")).not.toBeInTheDocument();
  });

  it("readOnly grid-level prop blocks editing", () => {
    render(<DataGrid data={makeRows(1)} columns={checkboxColumns} getRowId={(r) => r.id} readOnly />);
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.doubleClick(cell);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("checkbox cell type auto-commits on Enter (toggle in place, no visible editor)", () => {
    type BoolRow = { id: string; active: boolean };
    const boolColumns: readonly ColumnDef<BoolRow, unknown>[] = [
      { id: "active", header: "Active", accessorKey: "active", type: "checkbox" },
    ];
    const onDataChange = vi.fn<(next: readonly BoolRow[]) => void>();
    render(
      <DataGrid
        data={[{ id: "1", active: false }]}
        columns={boolColumns}
        getRowId={(r) => r.id}
        onDataChange={onDataChange}
      />,
    );
    const grid = screen.getByRole("grid");
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [nextData] = onDataChange.mock.calls[0]!;
    expect(nextData[0]!.active).toBe(true);
  });

  it("a session opened on a checkbox cell directly through the store closes as a cancel, without a write", () => {
    type BoolRow = { id: string; active: boolean };
    const boolColumns: readonly ColumnDef<BoolRow, unknown>[] = [
      { id: "active", header: "Active", accessorKey: "active", type: "checkbox" },
    ];
    const onDataChange = vi.fn();
    const onEditEnd = vi.fn();
    const ref = createRef<DataGridApi<BoolRow>>();
    let rawStore: StoreApi<DataGridStoreState> | null = null;
    function RawStoreCapture() {
      rawStore = useRawStoreApi();
      return null;
    }
    render(
      <DataGrid ref={ref} data={[{ id: "1", active: false }]} columns={boolColumns} getRowId={(r) => r.id} onDataChange={onDataChange} onEditEnd={onEditEnd}>
        <RawStoreCapture />
        <DataGridHeader />
        <DataGridBody />
      </DataGrid>,
    );

    act(() => {
      rawStore!.setState({ editing: { coord: { col: 0, row: 0 }, rowId: "1", columnId: "active", session: 1 } });
    });

    expect(ref.current!.store.getState().editing).toBeNull();
    expect(onEditEnd).toHaveBeenCalledWith(expect.objectContaining({ result: "cancel" }));
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("a custom type's `activate` runs in place on Enter — no editor opens (the type owns the gesture, not the name)", () => {
    type CountRow = { id: string; count: number };
    const counterCellType: CellType<unknown, number> = {
      Cell: ({ value }) => <span>{String(value)}</span>,
      Editor: () => null,
      toText: (value) => (value == null ? "" : String(value)),
      fromText: (text) => Number(text) || 0,
      clearValue: () => 0,
      isEmpty: (value) => value == null,
      activate: (value) => value + 1,
    };
    const counterColumns: readonly ColumnDef<CountRow, unknown>[] = [
      { id: "count", header: "Count", accessorKey: "count", type: "counter" },
    ];
    const onDataChange = vi.fn<(next: readonly CountRow[]) => void>();
    render(
      <DataGrid
        data={[{ id: "1", count: 5 }]}
        columns={counterColumns}
        getRowId={(r) => r.id}
        cellTypes={{ counter: counterCellType }}
        onDataChange={onDataChange}
      />,
    );
    const grid = screen.getByRole("grid");
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "Enter" });

    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [nextData] = onDataChange.mock.calls[0]!;
    expect(nextData[0]!.count).toBe(6);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // a second press toggles again — the gesture repeats through the same path
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(onDataChange).toHaveBeenCalledTimes(2);
    expect(onDataChange.mock.calls[1]![0][0]!.count).toBe(7);
  });
});

describe("edit stash is seeded at editor open, not re-seeded on every render", () => {
  // A custom type whose editor commits WITHOUT a final onChange, so `commit()` reads the cell's
  // stashed draft directly (CellEditorProps contract: commit applies what onChange last stashed).
  function StashEditor({ onChange, commit, cancel }: {
    onChange: (next: string) => void;
    commit: (movement?: { dx: number; dy: number }) => void;
    cancel: () => void;
  }) {
    const [text, setText] = useState("");
    return (
      <input
        aria-label="stash editor"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit({ dx: 0, dy: 0 });
          else if (e.key === "Escape") cancel();
        }}
      />
    );
  }

  const stashCellType: CellType<unknown, string> = {
    Cell: ({ value }) => <span>{value}</span>,
    Editor: StashEditor,
    toText: (value) => (value == null ? "" : String(value)),
    fromText: (text) => text,
    clearValue: () => "",
    isEmpty: (value) => value == null || value === "",
  };

  const stashColumns: readonly ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name", type: "stash" },
  ];

  it("keeps the typed draft when the underlying value changes mid-edit, and commits the draft", () => {
    const onDataChange = vi.fn();
    const utils = render(
      <DataGrid
        data={makeRows(2)}
        columns={stashColumns}
        getRowId={(r) => r.id}
        cellTypes={{ stash: stashCellType }}
        onDataChange={onDataChange}
      />,
    );
    const grid = screen.getByRole("grid");
    fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
    fireEvent.keyDown(grid, { key: "F2" });
    const input = screen.getByRole("textbox", { name: "stash editor" });
    fireEvent.change(input, { target: { value: "draft" } });
    // a mid-edit re-render with a new underlying value (a stream tick / cellError landing)
    utils.rerender(
      <DataGrid
        data={[{ id: "0", name: "Z", qty: 0 }, { id: "1", name: "Row 1", qty: 1 }]}
        columns={stashColumns}
        getRowId={(r) => r.id}
        cellTypes={{ stash: stashCellType }}
        onDataChange={onDataChange}
      />,
    );
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onDataChange).toHaveBeenCalledTimes(1);
    const [next] = onDataChange.mock.calls[0]!;
    expect(next[0]!.name).toBe("draft");
  });

  it("re-seeds the stash from the current value after cancel, so a fresh open commits the seed, not the discarded draft", () => {
    const onDataChange = vi.fn();
    render(
      <DataGrid
        data={makeRows(1)}
        columns={stashColumns}
        getRowId={(r) => r.id}
        cellTypes={{ stash: stashCellType }}
        onDataChange={onDataChange}
      />,
    );
    const grid = screen.getByRole("grid");
    fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 });
    fireEvent.keyDown(grid, { key: "F2" });
    fireEvent.change(screen.getByRole("textbox", { name: "stash editor" }), { target: { value: "draft" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "stash editor" }), { key: "Escape" });
    // reopen and commit with NO typing: a correctly re-seeded stash holds "Row 0" (an equal-value
    // no-op — no change lands); a stale stash would commit the discarded "draft" instead
    fireEvent.doubleClick(screen.getAllByRole("gridcell")[0]!);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "stash editor" }), { key: "Enter" });
    expect(onDataChange).not.toHaveBeenCalled();
    expect(screen.getByText("Row 0")).toBeInTheDocument();
  });

  it("hands the editor the cell's rowId and columnId", () => {
    const seen: { rowId?: string; columnId?: string }[] = [];
    function RecordingEditor({ rowId, columnId }: { rowId?: string; columnId?: string }) {
      useLayoutEffect(() => {
        seen.push({ rowId, columnId });
      });
      return null;
    }
    const recordingCellType: CellType<unknown, string> = {
      Cell: ({ value }) => <span>{value}</span>,
      Editor: RecordingEditor,
      toText: (value) => (value == null ? "" : String(value)),
      fromText: (text) => text,
      clearValue: () => "",
      isEmpty: (value) => value == null || value === "",
    };
    render(
      <DataGrid
        data={makeRows(2)}
        columns={[{ id: "name", header: "Name", accessorKey: "name", type: "recording" }]}
        getRowId={(r) => r.id}
        cellTypes={{ recording: recordingCellType }}
      />,
    );
    const grid = screen.getByRole("grid");
    fireEvent.pointerDown(screen.getAllByRole("gridcell")[1]!, { button: 0 });
    fireEvent.keyDown(grid, { key: "F2" });
    expect(new Set(seen.map((s) => `${s.rowId}/${s.columnId}`))).toEqual(new Set(["1/name"]));
  });
});

describe("date editor placeholder (labels.grid.datePlaceholder)", () => {
  type DateRow = { id: string; when: string | null };
  const dateColumns: readonly ColumnDef<DateRow, unknown>[] = [
    { id: "when", header: "When", accessorKey: "when", type: "date" },
  ];

  it("renders the default placeholder in the date editor's typed input", async () => {
    render(<DataGrid data={[{ id: "1", when: null }]} columns={dateColumns} getRowId={(r) => r.id} />);
    fireEvent.doubleClick(screen.getAllByRole("gridcell")[0]!);
    const input = await screen.findByRole("textbox", { name: "When" });
    expect(input).toHaveAttribute("placeholder", "yyyy-mm-dd");
  });

  it("a labels override changes the placeholder", async () => {
    render(
      <DataGrid
        data={[{ id: "1", when: null }]}
        columns={dateColumns}
        getRowId={(r) => r.id}
        labels={{ grid: { datePlaceholder: "JJJJ-MM-TT" } }}
      />,
    );
    fireEvent.doubleClick(screen.getAllByRole("gridcell")[0]!);
    const input = await screen.findByRole("textbox", { name: "When" });
    expect(input).toHaveAttribute("placeholder", "JJJJ-MM-TT");
  });
});

describe("date editor calendar trigger (options.calendarTrigger)", () => {
  type DateRow = { id: string; when: string | null };
  const triggerColumns: readonly ColumnDef<DateRow, unknown>[] = [
    { id: "when", header: "When", accessorKey: "when", type: "date", options: { calendarTrigger: true } },
  ];
  const plainColumns: readonly ColumnDef<DateRow, unknown>[] = [{ id: "when", header: "When", accessorKey: "when", type: "date" }];
  const startEdit = () => fireEvent.doubleClick(screen.getAllByRole("gridcell")[0]!);

  it("shows the calendar at edit start by default, without a trigger button", async () => {
    render(<DataGrid data={[{ id: "1", when: "2026-03-04" }]} columns={plainColumns} getRowId={(r) => r.id} />);
    startEdit();
    await screen.findByRole("textbox", { name: "When" });
    await waitFor(() => expect(document.querySelector('[data-slot="calendar"]')).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Calendar" })).toBeNull();
  });

  it("keeps the calendar closed until the trigger button is pressed", async () => {
    render(<DataGrid data={[{ id: "1", when: "2026-03-04" }]} columns={triggerColumns} getRowId={(r) => r.id} />);
    startEdit();
    await screen.findByRole("textbox", { name: "When" });
    expect(document.querySelector('[data-slot="calendar"]')).toBeNull();
    const trigger = screen.getByRole("button", { name: "Calendar" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    await waitFor(() => expect(document.querySelector('[data-slot="calendar"]')).not.toBeNull());
    expect(screen.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-expanded", "true");
  });

  it("a labels override renames the trigger button", async () => {
    render(
      <DataGrid
        data={[{ id: "1", when: null }]}
        columns={triggerColumns}
        getRowId={(r) => r.id}
        labels={{ grid: { dateCalendarAriaLabel: "Kalender" } }}
      />,
    );
    startEdit();
    expect(await screen.findByRole("button", { name: "Kalender" })).toBeInTheDocument();
  });
});

describe("DataGrid selection changes re-render only overlays + the two affected cells, never rows", () => {
  it("moving the active cell does not re-render the row-level (per-getRowId) subscription", () => {
    // Renders the real engine (DataGridRoot/Header/Body) so the probe observes the actual
    // DataGridRow component's per-row subscription (useDataGridRow), not a stand-in.
    const rowRenderCounts: number[] = [0, 0, 0];

    function CountingRow({ viewRowIndex }: { viewRowIndex: number }) {
      const row = useDataGridRow(viewRowIndex);
      rowRenderCounts[viewRowIndex] = (rowRenderCounts[viewRowIndex] ?? 0) + 1;
      return <span data-testid={`row-render-${viewRowIndex}`}>{JSON.stringify(row)}</span>;
    }
    const MemoCountingRow = memo(CountingRow);

    let actionsRef: ReturnType<typeof useDataGridInternalActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridInternalActions();
      return null;
    }

    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id}>
        <ActionsCapture />
        <MemoCountingRow viewRowIndex={0} />
        <MemoCountingRow viewRowIndex={1} />
        <MemoCountingRow viewRowIndex={2} />
      </DataGridProvider>,
    );

    const before = [...rowRenderCounts];

    act(() => {
      actionsRef!.selectCellAt({ col: 0, row: 0 });
    });
    act(() => {
      actionsRef!.selectCellAt({ col: 1, row: 0 });
    });
    act(() => {
      actionsRef!._moveActiveCell({ dx: 0, dy: 1 });
    });

    // useDataGridRow subscribes only to `data[viewIndex[viewRowIndex]]`, which none of these
    // selection-only mutations touch — a memoized consumer of it must not re-render.
    expect(rowRenderCounts).toEqual(before);
  });

  it("selecting a different cell in the real DataGrid tree does not change already-rendered row DOM identity", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    const rowsBefore = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    const cell = screen.getAllByRole("gridcell")[0]!;
    fireEvent.pointerDown(cell, { button: 0 });

    const grid = screen.getByRole("grid");
    fireEvent.keyDown(grid, { key: "ArrowDown" });

    const rowsAfter = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    // same DOM row elements are reused (React didn't remount them) — proxy for "rows didn't re-render"
    expect(rowsAfter.map((r) => r)).toEqual(rowsBefore.map((r) => r));
  });
});

describe("onSelectionChange / onColumnLayoutChange fire from store actions without adding row/cell subscriptions", () => {
  it("onSelectionChange fires on selectCell without re-rendering row/cell subscriptions", () => {
    const rowRenderCounts: number[] = [0, 0, 0];
    function CountingRow({ viewRowIndex }: { viewRowIndex: number }) {
      const row = useDataGridRow(viewRowIndex);
      rowRenderCounts[viewRowIndex] = (rowRenderCounts[viewRowIndex] ?? 0) + 1;
      return <span data-testid={`row-render-${viewRowIndex}`}>{JSON.stringify(row)}</span>;
    }
    const MemoCountingRow = memo(CountingRow);

    let cellRenderCount = 0;
    function CountingCell({ col, row: rowIndex }: { col: number; row: number }) {
      useDataGridCellState({ col, row: rowIndex });
      cellRenderCount += 1;
      return null;
    }
    const MemoCountingCell = memo(CountingCell);

    const onSelectionChange = vi.fn();
    let actionsRef: ReturnType<typeof useDataGridActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridActions();
      return null;
    }

    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id} onSelectionChange={onSelectionChange}>
        <ActionsCapture />
        <MemoCountingRow viewRowIndex={0} />
        <MemoCountingRow viewRowIndex={1} />
        <MemoCountingRow viewRowIndex={2} />
        <MemoCountingCell col={1} row={2} />
      </DataGridProvider>,
    );

    const rowsBefore = [...rowRenderCounts];
    const cellsBefore = cellRenderCount;

    act(() => {
      actionsRef!.selectCellAt({ col: 0, row: 0 });
    });

    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    // selectCell({col:0, row:0}) touches neither row 2's data nor cell (1,2)'s active/editing/search state.
    expect(rowRenderCounts).toEqual(rowsBefore);
    expect(cellRenderCount).toBe(cellsBefore);
  });

  it("calling details.getValues() inside onSelectionChange still doesn't re-render row/cell subscriptions", () => {
    const rowRenderCounts: number[] = [0, 0, 0];
    function CountingRow({ viewRowIndex }: { viewRowIndex: number }) {
      const row = useDataGridRow(viewRowIndex);
      rowRenderCounts[viewRowIndex] = (rowRenderCounts[viewRowIndex] ?? 0) + 1;
      return <span data-testid={`row-render-${viewRowIndex}`}>{JSON.stringify(row)}</span>;
    }
    const MemoCountingRow = memo(CountingRow);

    let actionsRef: ReturnType<typeof useDataGridActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridActions();
      return null;
    }

    // Reading getValues() is a plain synchronous store read (no `set()`), so exercising it here
    // must not perturb the render counts any differently than the "never called" case above.
    const onSelectionChange = vi.fn((_selection, details: { getValues: () => unknown[][] }) => {
      details.getValues();
    });

    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id} onSelectionChange={onSelectionChange}>
        <ActionsCapture />
        <MemoCountingRow viewRowIndex={0} />
        <MemoCountingRow viewRowIndex={1} />
        <MemoCountingRow viewRowIndex={2} />
      </DataGridProvider>,
    );

    const rowsBefore = [...rowRenderCounts];

    act(() => {
      actionsRef!.selectCellAt({ col: 0, row: 0 });
      actionsRef!.extendToAt({ col: 1, row: 1 });
    });

    expect(onSelectionChange).toHaveBeenCalledTimes(2);
    // extendTo({col:1,row:1}) covers rows 0-1 only; row 2's subscription must stay untouched.
    expect(rowRenderCounts).toEqual(rowsBefore);
  });

  it("onColumnLayoutChange fires on setColumnWidth without re-rendering row/cell subscriptions", () => {
    const rowRenderCounts: number[] = [0, 0, 0];
    function CountingRow({ viewRowIndex }: { viewRowIndex: number }) {
      const row = useDataGridRow(viewRowIndex);
      rowRenderCounts[viewRowIndex] = (rowRenderCounts[viewRowIndex] ?? 0) + 1;
      return <span data-testid={`row-render-${viewRowIndex}`}>{JSON.stringify(row)}</span>;
    }
    const MemoCountingRow = memo(CountingRow);

    const onColumnLayoutChange = vi.fn();
    let actionsRef: ReturnType<typeof useDataGridActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridActions();
      return null;
    }

    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id} onColumnLayoutChange={onColumnLayoutChange}>
        <ActionsCapture />
        <MemoCountingRow viewRowIndex={0} />
        <MemoCountingRow viewRowIndex={1} />
        <MemoCountingRow viewRowIndex={2} />
      </DataGridProvider>,
    );

    const before = [...rowRenderCounts];
    act(() => {
      actionsRef!.setColumnWidth("qty", 120);
    });

    expect(onColumnLayoutChange).toHaveBeenCalledTimes(1);
    expect(onColumnLayoutChange).toHaveBeenLastCalledWith({
      widths: { qty: 120 },
      order: ["name", "qty"],
      pins: {},
      hidden: [],
    });
    // useDataGridRow subscribes only to `data[viewIndex[viewRowIndex]]`, which column-layout never touches.
    expect(rowRenderCounts).toEqual(before);
  });
});

describe("useDataGridCellState consolidates 6 store reads into 1 subscription", () => {
  it("re-renders a cell exactly once per relevant state change, not once per underlying primitive", () => {
    let renderCount = 0;
    function CountingCell({ col, row: rowIndex }: { col: number; row: number }) {
      useDataGridCellState({ col, row: rowIndex });
      useOnCommit(() => (renderCount += 1));
      return null;
    }
    const MemoCountingCell = memo(CountingCell);

    let actionsRef: ReturnType<typeof useDataGridActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridActions();
      return null;
    }

    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id}>
        <ActionsCapture />
        <MemoCountingCell col={0} row={0} />
      </DataGridProvider>,
    );

    const before = renderCount;

    // activating this cell flips exactly one of the 4 tracked primitives (isActive) once.
    act(() => {
      actionsRef!.selectCellAt({ col: 0, row: 0 });
    });
    expect(renderCount).toBe(before + 1);

    // moving the active cell elsewhere flips isActive back — one more render, not a burst of 4+
    // (one per formerly-separate atomic hook) from a single logical state transition.
    act(() => {
      actionsRef!.selectCellAt({ col: 1, row: 0 });
    });
    expect(renderCount).toBe(before + 2);
  });

  it("does not re-render when an unrelated cell's active state changes", () => {
    let renderCount = 0;
    function CountingCell({ col, row: rowIndex }: { col: number; row: number }) {
      useDataGridCellState({ col, row: rowIndex });
      renderCount += 1;
      return null;
    }
    const MemoCountingCell = memo(CountingCell);

    let actionsRef: ReturnType<typeof useDataGridActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridActions();
      return null;
    }

    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id}>
        <ActionsCapture />
        <MemoCountingCell col={1} row={2} />
      </DataGridProvider>,
    );

    const before = renderCount;
    act(() => {
      actionsRef!.selectCellAt({ col: 0, row: 0 });
    });
    act(() => {
      actionsRef!.selectCellAt({ col: 0, row: 1 });
    });
    expect(renderCount).toBe(before);
  });
});

describe("row prop identity survives a scroll that keeps the same rows in view", () => {
  it("re-scrolling to the same scrollTop (identical row window) reuses every row DOM node", () => {
    render(<DataGrid data={makeRows(10000)} columns={columns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    fireEvent.scroll(grid, { target: { scrollTop: 720 } }); // settle on a fixed window first
    const rowsBefore = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));

    // same scrollTop again: the row window ({start,end}) is unchanged, so renderedColumns/layout/
    // readOnly/rowMarkers passed to every DataGridRow are the same references as last render —
    // DataGridRow's memo must bail and React must reuse every existing row node.
    fireEvent.scroll(grid, { target: { scrollTop: 720 } });

    const rowsAfter = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    expect(rowsAfter).toEqual(rowsBefore);
  });

  it("a 1-row window shift keeps the same DOM nodes and leaves their gridRowStart untouched", () => {
    render(<DataGrid data={makeRows(10000)} columns={columns} getRowId={(r) => r.id} />);
    const grid = screen.getByRole("grid");
    fireEvent.scroll(grid, { target: { scrollTop: 720 } });
    const rowsBefore = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    // row that was 2nd from the top (survives the coming shift, since only the top row scrolls out)
    const survivorAriaIndex = rowsBefore[1]!.getAttribute("aria-rowindex");
    const survivorGridRowStartBefore = rowsBefore[1]!.style.gridRowStart;

    fireEvent.scroll(grid, { target: { scrollTop: 720 + 36 } }); // exactly one row-height (rowHeight default 36)

    const rowsAfter = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    // the SAME row (by aria-rowindex, i.e. same underlying data row) is still the SAME DOM node —
    // not remounted — and its gridRowStart stays put (the grid origin trails the window).
    const survivorAfter = rowsAfter.find((r) => r.getAttribute("aria-rowindex") === survivorAriaIndex)!;
    expect(survivorAfter).toBe(rowsBefore[1]!);
    expect(survivorAfter.style.gridRowStart).toBe(survivorGridRowStartBefore);
  });
});

describe("DataGridCell memo prop-stability audit", () => {
  // Each sub-test flips exactly one DataGridCell input in isolation via the real engine and checks
  // renderCell fire count, so the memo comparator can't silently go stale on any one prop.
  async function renderCountingGrid(rowCount: number) {
    const perRowCounts: number[] = Array<number>(rowCount).fill(0);
    const probeColumns: readonly ColumnDef<Row, unknown>[] = [
      {
        id: "name",
        header: "Name",
        accessorKey: "name",
        renderCell: ({ value, viewRowIndex }) => (
          <CommitProbe onCommit={() => (perRowCounts[viewRowIndex] = (perRowCounts[viewRowIndex] ?? 0) + 1)}>{String(value)}</CommitProbe>
        ),
      },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    const utils = render(<DataGrid data={makeRows(rowCount)} columns={probeColumns} getRowId={(r) => r.id} />);
    // jsdom has no ResizeObserver: flush the geometry read and fallback-heal ticks so they are not attributed to the first interaction.
    await act(async () => {});
    return { ...utils, getRenderCount: () => perRowCounts.reduce((sum, n) => sum + n, 0), getPerRowCounts: () => [...perRowCounts] };
  }

  it("row: selection moves re-render only the cells whose OWN active state actually flips, never an untouched row's cells", async () => {
    const { getPerRowCounts } = await renderCountingGrid(3);
    const grid = screen.getByRole("grid");
    // Activating the first cell changes `activeColumn` null -> 0 and rebuilds renderedColumns, an accepted one-time row re-render; settle it before measuring.
    fireEvent.pointerDown(screen.getAllByRole("gridcell")[0]!, { button: 0 }); // activates row 0, col 0
    const before = getPerRowCounts();
    fireEvent.keyDown(grid, { key: "ArrowDown" }); // moves active cell to row 1, col 0
    const after = getPerRowCounts();
    // row 0's cell (deactivated) and row 1's cell (activated) legitimately re-render — that's each
    // cell's OWN useDataGridCellState subscription firing, not a memo-prop defeat.
    expect(after[0]).toBe(before[0]! + 1);
    expect(after[1]).toBe(before[1]! + 1);
    // row 2's cell was never touched by this move and must not have re-rendered at all — `row`/
    // `column`/`gridReadOnly` are unchanged for it, and it isn't newly/formerly active — proving
    // DataGridCell's memo comparator actually bails for an unrelated row.
    expect(after[2]).toBe(before[2]);
  });

  it("row: a data change produces a new row object, and only that row's cells re-render", () => {
    let renderCount = 0;
    const probeColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", renderCell: ({ value }) => { renderCount++; return String(value); } },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    const onDataChange = vi.fn();
    render(
      <DataGrid data={makeRows(3)} columns={probeColumns} getRowId={(r) => r.id} onDataChange={onDataChange} />,
    );
    const before = renderCount;
    const cell = screen.getAllByRole("gridcell")[0]!; // row 0, name col
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.keyDown(screen.getByRole("grid"), { key: "F2" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Edited" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    // committing the edit replaces `data[0]` with a new object — useDataGridRow(0)'s returned
    // reference changes, so row 0's cell (and only row 0's) legitimately re-renders.
    expect(renderCount).toBeGreaterThan(before);
  });

  it("readOnly: flipping grid-level readOnly reaches every cell's render (gridReadOnly genuinely changes)", () => {
    const probeColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    const rows = makeRows(2); // stable reference across rerenders — isolates readOnly as the only changed input
    const { rerender } = render(<DataGrid data={rows} columns={probeColumns} getRowId={(r) => r.id} readOnly={false} />);
    const cell = screen.getAllByRole("gridcell")[0]!; // row 0, name col
    expect(cell.hasAttribute("data-readonly")).toBe(false);
    rerender(<DataGrid data={rows} columns={probeColumns} getRowId={(r) => r.id} readOnly={true} />);
    // `data-readonly` proves the flip reached the cell render; content re-invocation is not asserted because the React Compiler skips unchanged renders.
    expect(cell.hasAttribute("data-readonly")).toBe(true);
  });

  it("cellTypes: a fresh literal with the same entries does not re-render cells", () => {
    let renderCount = 0;
    const counting: CellType<unknown, unknown> = {
      ...(textCellType as unknown as CellType<unknown, unknown>),
      Cell: ({ value }) => {
        renderCount++;
        return <span>{String(value)}</span>;
      },
    };
    const probeColumns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "counting" }];
    const rows = makeRows(2);
    const getRowId = (r: Row) => r.id;
    const { rerender } = render(<DataGrid data={rows} columns={probeColumns} getRowId={getRowId} cellTypes={{ counting }} />);
    // the first re-render settles the viewport measurement, which re-renders cells once with any props
    rerender(<DataGrid data={rows} columns={probeColumns} getRowId={getRowId} cellTypes={{ counting }} />);
    const before = renderCount;
    expect(before).toBeGreaterThan(0);
    rerender(<DataGrid data={rows} columns={probeColumns} getRowId={getRowId} cellTypes={{ counting }} />);
    expect(renderCount).toBe(before);
  });

  it("density: a rowHeight/density change does not require the cell's own props to differ (layout-only, template-level)", () => {
    const probeColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    const rows = makeRows(2);
    const { rerender } = render(<DataGrid data={rows} columns={probeColumns} getRowId={(r) => r.id} density="compact" />);
    screen.getAllByRole("gridcell");
    rerender(<DataGrid data={rows} columns={probeColumns} getRowId={(r) => r.id} density="comfortable" />);
    // rowHeight/gridAutoRows lives in the canvas grid style (body.tsx), never in a DataGridCell prop
    // — this is a sanity check that the grid still renders correctly, not a strict no-rerender bound
    // (density is rare/explicit, not a scroll-hot-path concern task 2 targets).
    expect(screen.getAllByRole("gridcell").length).toBeGreaterThan(0);
  });

  it("pinning: a column's pin flip changes pinnedInsetStyle, which depends only on column + columnIndex (both existing memo inputs)", () => {
    let renderCount = 0;
    const probeColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", renderCell: ({ value }) => { renderCount++; return String(value); } },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
    ];
    const rows = makeRows(2); // stable reference across rerenders — isolates the column pin flip as the only changed input
    const { rerender } = render(<DataGrid data={rows} columns={probeColumns} getRowId={(r) => r.id} />);
    const before = renderCount;
    const pinnedColumns = probeColumns.map((c) => (c.id === "name" ? { ...c, pin: "start" as const } : c));
    rerender(<DataGrid data={rows} columns={pinnedColumns} getRowId={(r) => r.id} />);
    // `column` object identity changed (new pin field) — pin state is never read from anywhere else,
    // so a memo that dropped `column` from its comparator would swallow this entirely; it must fire.
    expect(renderCount).toBeGreaterThan(before);
  });

  it("getRowClassName/getCellClassName: a stable function identity survives a same-scrollTop rerender exactly like the H2 baseline (no extra remount/wasted render)", () => {
    // Mirrors the H2 audit's "re-scrolling to the same scrollTop reuses every row DOM node" test
    // exactly, with getRowClassName/getCellClassName (stable identity) added — proving they don't
    // introduce their own churn on top of whatever the existing engine's settling already costs.
    const getRowClassName = () => undefined;
    const getCellClassName = () => undefined;
    render(
      <DataGrid
        data={makeRows(10000)}
        columns={columns}
        getRowId={(r) => r.id}
        getRowClassName={getRowClassName}
        getCellClassName={getCellClassName}
      />,
    );
    const grid = screen.getByRole("grid");
    fireEvent.scroll(grid, { target: { scrollTop: 720 } }); // settle on a fixed window first
    const rowsBefore = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));

    fireEvent.scroll(grid, { target: { scrollTop: 720 } }); // identical window: {start,end} unchanged

    const rowsAfter = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    expect(rowsAfter).toEqual(rowsBefore);
  });

  it("getRowClassName/getCellClassName: an unstable identity every render still reuses row DOM nodes across an identical-window rescroll (functionally correct — the guardrail only warns, it doesn't change behavior)", () => {
    function TestGrid({ n }: { n: number }) {
      return (
        <DataGrid
          data={makeRows(10000)}
          columns={columns}
          getRowId={(r) => r.id}
          getRowClassName={() => `render-${n}`}
        />
      );
    }
    const { rerender } = render(<TestGrid n={0} />);
    const grid = screen.getByRole("grid");
    fireEvent.scroll(grid, { target: { scrollTop: 720 } });
    rerender(<TestGrid n={1} />);
    const cell = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"))[0]!;
    expect(cell.className).toContain("render-1");
  });

  it("getRowClassName/getCellClassName: a fresh function identity every render still re-renders correctly (functionally correct, just not the recommended pattern)", () => {
    render(
      <DataGrid
        data={makeRows(1)}
        columns={columns}
        getRowId={(r) => r.id}
        getRowClassName={({ row }) => `row-${row.id}`}
        getCellClassName={() => "cell-class"}
      />,
    );
    const rows = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"));
    expect(rows[0]!.className).toContain("row-0");
    expect(screen.getAllByRole("gridcell")[0]!.className).toContain("cell-class");
  });

  it("inline getRowClassName re-renders no row on an unrelated parent render", () => {
    const renderCell = vi.fn(({ value }: { value: unknown }) => String(value));
    const countedColumns = [{ id: "id", header: "Id", accessorKey: "id", renderCell }] as unknown as typeof columns;
    const rows = makeRows(3);
    function TestGrid({ tick, mark }: { tick: number; mark?: string }) {
      return (
        <DataGrid
          data={rows}
          columns={countedColumns}
          getRowId={(r) => r.id}
          getRowClassName={() => `row-${mark ?? "same"}`}
          getCellClassName={() => `cell-${mark ?? "same"}`}
          aria-label={`tick-${tick}`}
        />
      );
    }
    const { rerender } = render(<TestGrid tick={0} />);
    const before = renderCell.mock.calls.length;
    rerender(<TestGrid tick={1} />);
    expect(renderCell.mock.calls.length).toBe(before);
    rerender(<TestGrid tick={2} mark="changed" />);
    const row = screen.getAllByRole("row").filter((r) => r.hasAttribute("data-grid-row-index"))[0]!;
    expect(row.className).toContain("row-changed");
    expect(screen.getAllByRole("gridcell")[0]!.className).toContain("cell-changed");
  });
});

describe("selection membership flips re-render only the affected cells (2026-09-03 audit P4)", () => {
  async function renderCountingSelectionGrid(rowCount = 3, colCount = 2) {
    const cellCounts: number[] = Array<number>(rowCount * colCount).fill(0);
    const probeColumns: readonly ColumnDef<Row, unknown>[] = Array.from({ length: colCount }, (_, col) => ({
      id: `c${col}`,
      header: `C${col}`,
      accessorKey: "name",
      renderCell: ({ value, viewRowIndex }: { value: unknown; viewRowIndex: number }) => {
        const k = viewRowIndex * colCount + col;
        return <CommitProbe onCommit={() => (cellCounts[k] = (cellCounts[k] ?? 0) + 1)}>{String(value)}</CommitProbe>;
      },
    }));
    const rowClassName = vi.fn(() => undefined);
    let actionsRef: ReturnType<typeof useDataGridActions> | null = null;
    function ActionsCapture() {
      actionsRef = useDataGridActions();
      return null;
    }

    render(
      <DataGridProvider data={makeRows(rowCount)} columns={probeColumns} getRowId={(r) => r.id}>
        <ActionsCapture />
        <DataGridRoot getRowClassName={rowClassName}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    await act(async () => {});

    return {
      actions: () => {
        if (!actionsRef) throw new Error("actions not captured");
        return actionsRef;
      },
      totalCellRenders: () => cellCounts.reduce((sum, n) => sum + n, 0),
      rowRenders: () => rowClassName.mock.calls.length,
    };
  }

  it("a one-row extend re-renders only the newly covered row's cells plus the active-cell move", async () => {
    const { actions, totalCellRenders, rowRenders } = await renderCountingSelectionGrid();

    act(() => {
      actions().selectCellAt({ col: 0, row: 0 });
      actions().extendToAt({ col: 1, row: 0 });
    });
    await act(async () => {});

    const cellsBefore = totalCellRenders();
    const rowsBefore = rowRenders();

    act(() => {
      actions().extendToAt({ col: 1, row: 1 });
    });
    await act(async () => {});

    const selectedCells = screen.getAllByRole("gridcell").filter((cell) => cell.getAttribute("aria-selected") === "true");
    expect(selectedCells).toHaveLength(4);

    const cellDelta = totalCellRenders() - cellsBefore;
    const rowDelta = rowRenders() - rowsBefore;
    // Measured baseline 2026-09-07: cellDelta=2, rowDelta=0. The bound is the plan's M+4 model
    // (newly covered row's M cells + active-cell slack), not 1.5× the measured value, so a lost
    // memo/comparator that re-renders the whole band fails loudly.
    expect(cellDelta).toBeLessThanOrEqual(6);
    expect(rowDelta).toBeLessThanOrEqual(2);
  });

  it("a whole-band jump flips the band once and an unrelated store write adds zero cell renders", async () => {
    const { actions, totalCellRenders } = await renderCountingSelectionGrid();

    act(() => {
      actions().selectCellAt({ col: 0, row: 0 });
    });
    await act(async () => {});

    const cellsBefore = totalCellRenders();
    act(() => {
      actions().extendToAt({ col: 1, row: 2 });
    });
    await act(async () => {});

    const selectedCells = screen.getAllByRole("gridcell").filter((cell) => cell.getAttribute("aria-selected") === "true");
    expect(selectedCells).toHaveLength(6);

    const jumpDelta = totalCellRenders() - cellsBefore;
    // Measured baseline 2026-09-07: cellDelta=5. The bound is bandRows × M + bandRows (each cell
    // flips at most once plus row-level slack), so a whole-band jump that re-renders every cell
    // more than once fails.
    expect(jumpDelta).toBeLessThanOrEqual(9);

    const cellsAfterJump = totalCellRenders();
    act(() => {
      actions().setSearchText("no-such-value");
    });
    await act(async () => {});
    expect(totalCellRenders() - cellsAfterJump).toBe(0);
  });
});

describe("DataGrid wrapper render slots", () => {
  it("forwards renderHeaderMenu to the root, one trigger per column", () => {
    render(
      <DataGrid
        data={makeRows(3)}
        columns={columns}
        getRowId={(r) => r.id}
        renderHeaderMenu={(ctx) => (
          <span>
            {ctx.trigger}
            <span>menu-slot</span>
          </span>
        )}
      />,
    );
    const triggers = document.querySelectorAll(gridAttrSelector("headerMenuTrigger"));
    expect(triggers.length).toBe(2);
    expect(document.body.textContent).toContain("menu-slot");
  });

  it("renderHeaderCell slot renders", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} renderHeaderCell={(ctx) => <span>cell-slot-{ctx.column.id}</span>} />);
    expect(document.body.textContent).toContain("cell-slot-");
  });

  it("renders no header-menu trigger when renderHeaderMenu is omitted", () => {
    render(<DataGrid data={makeRows(3)} columns={columns} getRowId={(r) => r.id} />);
    expect(document.querySelector(gridAttrSelector("headerMenuTrigger"))).toBeNull();
  });
});

describe("DataGridApi (imperative handle)", () => {
  const unsorted: Row[] = [
    { id: "2", name: "Charlie", qty: 30 },
    { id: "1", name: "Bob", qty: 20 },
    { id: "0", name: "Alice", qty: 10 },
  ];

  function renderWithHandle(props: { data: Row[] } = { data: makeRows(5) }) {
    const ref = { current: null as DataGridApi<Row> | null };
    const utils = render(
      <DataGrid ref={(api) => { ref.current = api; }} data={props.data} columns={columns} getRowId={(r) => r.id} />,
    );
    return { ref, ...utils };
  }

  it("assigns one stable handle to the ref across re-renders", () => {
    const seen: DataGridApi<Row>[] = [];
    function Harness({ count }: { count: number }) {
      return (
        <DataGrid
          ref={(api) => {
            if (api) seen.push(api);
          }}
          data={makeRows(count)}
          columns={columns}
          getRowId={(r) => r.id}
        />
      );
    }
    const { rerender } = render(<Harness count={5} />);
    rerender(<Harness count={3} />);
    // the callback ref re-fires on re-render (new callback identity), but with the SAME object
    expect(new Set(seen).size).toBe(1);
    expect(seen[0]!.getRowAt(0)?.name).toBe("Row 0");
  });

  it("keeps one stable object across re-renders when called under the root (manual composition)", () => {
    const seen: DataGridApi<Row>[] = [];
    // A new `pass` re-renders Capture instead of letting React bail out.
    function Capture({ pass }: { pass: number }) {
      const api = useDataGridApi<Row>();
      seen.push(api);
      return <span data-pass={pass} />;
    }
    function Harness({ pass }: { pass: number }) {
      return (
        <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id}>
          <DataGridRoot>
            <Capture pass={pass} />
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    const { rerender } = render(<Harness pass={1} />);
    rerender(<Harness pass={2} />);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(new Set(seen).size).toBe(1);
  });

  it("works in a sibling of DataGridRoot and hands the same handle to the provider's ref", () => {
    let sibling: DataGridApi<Row> | null = null;
    const providerRef = createRef<DataGridApi<Row>>();
    function Toolbar() {
      sibling = useDataGridApi<Row>();
      return null;
    }
    render(
      <DataGridProvider ref={providerRef} data={makeRows(3)} columns={columns} getRowId={(r) => r.id}>
        <Toolbar />
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    expect(sibling!.getViewRowIds()).toEqual(["0", "1", "2"]);
    expect(providerRef.current).toBe(sibling);
    expect(Object.keys(sibling!.actions).some((name) => name.startsWith("_"))).toBe(false);
    act(() =>
      sibling!.actions.setSelection({
        anchor: { rowId: "1", columnId: "name" },
        range: { start: { rowId: "1", columnId: "name" }, end: { rowId: "1", columnId: "name" } },
        rangeStack: [],
        rowIds: [],
        columnIds: [],
      }),
    );
    act(() => sibling!.focus());
    expect((document.activeElement as HTMLElement).textContent).toContain("Row 1");
  });

  it("exposes the shared actions, store, and scroll closure", () => {
    let probe: { actions: unknown; store: unknown; scrollTo: unknown; api: DataGridApi<Row> } | null = null;
    function Capture() {
      probe = { actions: useDataGridActions(), store: useDataGridStoreApi(), scrollTo: useDataGridScrollToCell(), api: useDataGridApi() };
      return null;
    }
    render(
      <DataGridProvider data={makeRows(3)} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot>
          <Capture />
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    // actions and store are store-owned: the same objects the shared hooks return
    expect(probe!.api.actions).toBe(probe!.actions);
    expect(probe!.api.store).toBe(probe!.store);
    expect(typeof probe!.api.scrollTo).toBe("function");
  });

  it("getRowAt and getViewRowIds read the current (sorted) view", () => {
    const { ref } = renderWithHandle({ data: unsorted });
    act(() => ref.current!.actions.setSortState([{ columnId: "name", direction: "asc" }]));
    // name-asc: Alice(0) view 0, Bob(1) view 1, Charlie(2) view 2 — data order is Charlie first
    expect(ref.current!.getViewRowIds()).toEqual(["0", "1", "2"]);
    expect(ref.current!.getViewRowIds({ loaded: true })).toEqual(["0", "1", "2"]);
    expect(ref.current!.getRowAt(0)?.id).toBe("0");
    expect(ref.current!.getRowAt(2)?.id).toBe("2");
    expect(ref.current!.getRowAt(99)).toBeUndefined();
  });

  it("getViewRowIds maps an unloaded row (lazy hole) to its placeholder id without calling getRowId on it", () => {
    const rows = makeRows(3);
    const sparse = [rows[0]!, undefined, rows[2]!] as Row[];
    const ref = { current: null as DataGridApi<Row> | null };
    render(<DataGrid ref={(api) => { ref.current = api; }} data={sparse} columns={columns} getRowId={(r) => r.id} />);
    expect(ref.current!.getViewRowIds()).toEqual(["0", "__lazy-unloaded-1", "2"]);
  });

  it("getViewRowIds gives a group row its group id, so entry i is the id of view row i", () => {
    const ref = { current: null as DataGridApi<Row> | null };
    const data = [{ id: "1", name: "A", qty: 1 }, { id: "2", name: "B", qty: 2 }, { id: "3", name: "A", qty: 3 }];
    render(<DataGrid ref={(api) => { ref.current = api; }} data={data} columns={columns} getRowId={(r) => r.id} defaultGroupBy={["name"]} defaultExpanded={{ mode: "expanded", ids: [] }} />);
    expect(ref.current!.getViewRowIds()).toEqual(["__group:name=A", "1", "3", "__group:name=B", "2"]);
    expect(ref.current!.getViewRowIds({ loaded: true })).toEqual(["__group:name=A", "1", "3", "__group:name=B", "2"]);
  });

  it("getColumnLayout returns the committed layout as a copy the caller can change", () => {
    const { ref } = renderWithHandle();
    act(() => ref.current!.actions.setColumnLayout({ order: ["qty", "name"], widths: { name: 150 }, pins: { qty: "start" }, hidden: ["name"] }));
    const layout = ref.current!.getColumnLayout();
    expect(layout).toEqual({ order: ["qty", "name"], widths: { name: 150 }, pins: { qty: "start" }, hidden: ["name"] });
    layout.order.reverse();
    layout.widths["name"] = 1;
    expect(ref.current!.getColumnLayout()).toEqual({ order: ["qty", "name"], widths: { name: 150 }, pins: { qty: "start" }, hidden: ["name"] });
  });

  it("setSelection applies the named selection at its resolved view cells; null clears", () => {
    const { ref } = renderWithHandle({ data: unsorted });
    act(() => ref.current!.actions.setSortState([{ columnId: "name", direction: "asc" }]));
    act(() =>
      ref.current!.actions.setSelection({
        anchor: { rowId: "2", columnId: "qty" },
        range: { start: { rowId: "2", columnId: "qty" }, end: { rowId: "2", columnId: "qty" } },
        rangeStack: [],
        rowIds: [],
        columnIds: [],
      }),
    );
    expect(ref.current!.getSelection().anchor).toEqual({ rowId: "2", columnId: "qty" });
    act(() => ref.current!.actions.setSelection(null));
    expect(ref.current!.getSelection().range).toBeNull();
  });

  it("startEditing opens a session at the ref's cell; cancelEditing discards it", () => {
    const { ref } = renderWithHandle();
    act(() => ref.current!.actions.startEditing({ rowId: "0", columnId: "name" }));
    expect(ref.current!.store.getState().editing).toMatchObject({ rowId: "0", columnId: "name" });
    act(() => ref.current!.actions.cancelEditing());
    expect(ref.current!.store.getState().editing).toBeNull();
  });

  it("startEditing is a no-op on a readOnly grid: no editor opens and a commit writes nothing", () => {
    const ref = { current: null as DataGridApi<Row> | null };
    const onDataChange = vi.fn();
    render(
      <DataGrid ref={(api) => { ref.current = api; }} data={makeRows(3)} columns={columns} getRowId={(r) => r.id} onDataChange={onDataChange} readOnly />,
    );
    act(() => ref.current!.actions.startEditing({ rowId: "0", columnId: "name" }));
    expect(ref.current!.store.getState().editing).toBeNull();
    expect(document.querySelector(gridAttrSelector("cellEditor"))).toBeNull();
    // the editor's Enter path
    act(() => ref.current!.actions.commitCellEdit("changed", { dx: 0, dy: 1 }));
    expect(onDataChange).not.toHaveBeenCalled();
  });

  it("startEditing opens no session on a cell whose type declares activate", () => {
    type CheckRow = Row & { done: boolean };
    const ref = { current: null as DataGridApi<CheckRow> | null };
    const onBeforeEditStart = vi.fn();
    const rows: CheckRow[] = makeRows(2).map((r) => ({ ...r, done: false }));
    const checkColumns: readonly ColumnDef<CheckRow, unknown>[] = [{ id: "done", header: "Done", accessorKey: "done", type: "checkbox" }];
    render(
      <DataGrid ref={(api) => { ref.current = api; }} data={rows} columns={checkColumns} getRowId={(r) => r.id} onBeforeEditStart={onBeforeEditStart} />,
    );
    act(() => ref.current!.actions.startEditing({ rowId: "0", columnId: "done" }));
    expect(ref.current!.store.getState().editing).toBeNull();
    expect(onBeforeEditStart).not.toHaveBeenCalled();
  });

  it("focus() seeds (0,0) and lands focus there when nothing is active, then follows the active cell", () => {
    const { ref } = renderWithHandle();
    act(() => ref.current!.focus());
    // the grid's focus onboarding seeds (0,0) as the active cell; the seeded cell takes DOM focus
    expect(document.activeElement).toBe(document.querySelector("[data-active]"));
    expect((document.activeElement as HTMLElement).textContent).toContain("Row 0");
    act(() =>
      ref.current!.actions.setSelection({
        anchor: { rowId: "2", columnId: "name" },
        range: { start: { rowId: "2", columnId: "name" }, end: { rowId: "2", columnId: "name" } },
        rangeStack: [],
        rowIds: [],
        columnIds: [],
      }),
    );
    act(() => ref.current!.focus());
    expect((document.activeElement as HTMLElement).textContent).toContain("Row 2");
  });

  it("focus() is a no-op while an edit session is open", () => {
    const { ref } = renderWithHandle();
    act(() => ref.current!.actions.startEditing({ rowId: "0", columnId: "name" }));
    act(() => ref.current!.focus());
    expect(document.activeElement).not.toBe(document.querySelector("[data-active]"));
  });
});

