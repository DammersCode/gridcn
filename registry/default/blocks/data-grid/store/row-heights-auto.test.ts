import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; note: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "note", header: "Note", accessorKey: "note" }];
const rows: Row[] = Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, note: `n${i}` }));

function makeStore(getRowHeight: (row: Row) => number | "auto") {
  const store = createDataGridStore({ columns, getRowId: (row: Row) => row.id, defaultData: rows, getRowHeight } as unknown as InternalSyncProps);
  return { store, internal: () => getInternalActions(store), heights: () => Array.from({ length: 4 }, (_, i) => store.getState().rowGeometry.heightOf(i)) };
}

describe('getRowHeight "auto"', () => {
  it("lays an auto row out at rowHeight until it is measured, then at its measured px", () => {
    const grid = makeStore((row) => (row.id === "r3" ? 50 : "auto"));
    expect(grid.heights()).toEqual([36, 36, 36, 50]);
    grid.internal()._measureRows(new Map([["r1", 90.4]]));
    expect(grid.heights()).toEqual([36, 90, 36, 50]);
  });

  it("never lays an auto row out below rowHeight and ignores ids of rows that are not auto", () => {
    const grid = makeStore((row) => (row.id === "r3" ? 50 : "auto"));
    grid.internal()._measureRows(new Map([["r0", 12], ["r3", 99], ["gone", 70]]));
    expect(grid.heights()).toEqual([36, 36, 36, 50]);
  });

  it("keeps the measured px across a sort, which moves the row", () => {
    const grid = makeStore(() => "auto");
    grid.internal()._measureRows(new Map([["r0", 72]]));
    grid.store.getState().actions.setSortState([{ columnId: "note", direction: "desc" }]);
    expect(grid.heights()).toEqual([36, 36, 36, 72]);
  });

  it("ignores a late measure of a row that a write replaced", () => {
    const grid = makeStore(() => "auto");
    grid.store.getState().actions.replaceRowId("r1", { id: "x1", note: "x" });
    grid.internal()._measureRows(new Map([["r1", 80]]));
    expect(grid.heights()).toEqual([36, 36, 36, 36]);
  });

  it("measures a row that a move took to a new index", () => {
    const grid = makeStore(() => "auto");
    grid.store.getState().actions.moveRowsBy([0], 1);
    grid.internal()._measureRows(new Map([["r1", 90]]));
    expect(grid.heights()).toEqual([90, 36, 36, 36]);
  });

  it("measures every row after controlled data comes back reversed", () => {
    const getRowHeight = () => "auto" as const;
    const props = (data: Row[]) => ({ columns, getRowId: (row: Row) => row.id, data, getRowHeight }) as unknown as InternalSyncProps;
    const store = createDataGridStore(props(rows));
    getInternalActions(store)._syncProps(props([...rows].reverse()));
    getInternalActions(store)._measureRows(new Map(rows.map((row, i) => [row.id, 40 + i])));
    expect(Array.from({ length: 4 }, (_, i) => store.getState().rowGeometry.heightOf(i))).toEqual([43, 42, 41, 40]);
  });

  it("lays the rows out again when getRowHeight turns from \"auto\" to a number equal to the measures, and not for a new arrow", () => {
    const props = (getRowHeight: () => number | "auto") => ({ columns, getRowId: (row: Row) => row.id, defaultData: rows, getRowHeight }) as unknown as InternalSyncProps;
    const store = createDataGridStore(props(() => "auto"));
    const internal = getInternalActions(store);
    internal._measureRows(new Map(rows.map((row) => [row.id, 50])));
    const measuredGeometry = store.getState().rowGeometry;
    internal._syncProps(props(() => 50));
    const fixedGeometry = store.getState().rowGeometry;
    expect(fixedGeometry).not.toBe(measuredGeometry);
    internal._measureRows(new Map([["r1", 90]]));
    expect(store.getState().rowGeometry.heightOf(1)).toBe(50);
    internal._syncProps(props(() => 50));
    expect(store.getState().rowGeometry).toBe(fixedGeometry);
  });

  it("forgets the measure of a row that left the data", () => {
    const grid = makeStore(() => "auto");
    grid.internal()._measureRows(new Map([["r1", 80]]));
    const { refreshRowHeights } = grid.store.getState().actions;
    grid.store.setState({ data: rows.filter((row) => row.id !== "r1") });
    refreshRowHeights();
    grid.store.setState({ data: rows });
    refreshRowHeights();
    expect(grid.heights()).toEqual([36, 36, 36, 36]);
  });

  it("lays a measured row out at least at a raised rowHeight", () => {
    const grid = makeStore(() => "auto");
    grid.internal()._measureRows(new Map([["r1", 40]]));
    grid.internal()._setRowHeight(48);
    expect(grid.heights()).toEqual([48, 48, 48, 48]);
  });

  it("tells which rows are auto", () => {
    const grid = makeStore((row) => (row.id === "r3" ? 50 : "auto"));
    expect(grid.internal()._rowIsAuto(rows[0], 0)).toBe(true);
    expect(grid.internal()._rowIsAuto(rows[3], 3)).toBe(false);
  });
  it("drops the measure of a row that leaves data of the same length, and keeps the measure of a row that moves", () => {
    const getRowHeight = () => "auto" as const;
    const props = (data: Row[]) => ({ columns, getRowId: (row: Row) => row.id, data, getRowHeight }) as unknown as InternalSyncProps;
    const store = createDataGridStore(props(rows));
    const internal = getInternalActions(store);
    const heights = () => Array.from({ length: 4 }, (_, i) => store.getState().rowGeometry.heightOf(i));
    internal._measureRows(new Map([["r0", 80], ["r1", 90]]));
    const fresh = { id: "x", note: "x" };
    internal._syncProps(props([rows[1]!, rows[2]!, rows[3]!, fresh]));
    expect(heights()).toEqual([90, 36, 36, 36]);
    internal._syncProps(props([rows[0]!, rows[1]!, rows[2]!, rows[3]!]));
    expect(heights()).toEqual([36, 90, 36, 36]);
  });
});
