import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";
import { DEFAULT_MAX_WRITE_CELLS } from "./write-cap";

type Row = { id: string; a: string; b: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
];

function selectAllAndDelete(rowCount: number, props: Partial<InternalSyncProps> = {}) {
  const onDataChange = vi.fn();
  const data = Array.from({ length: rowCount }, (_, i) => ({ id: `r${i}`, a: "x", b: "y" }));
  const store = createDataGridStore({ data, columns, getRowId: (row: Row) => row.id, onDataChange, ...props } as InternalSyncProps);
  const { actions } = store.getState();
  actions.selectCellAt({ col: 0, row: 0 });
  actions.extendToAt({ col: 1, row: rowCount - 1 });
  actions.deleteSelection();
  return { onDataChange, state: store.getState() };
}

afterEach(() => vi.restoreAllMocks());

describe("Delete under maxWriteCells", () => {
  it("clears a selection of exactly the default cap of 200,000 cells", () => {
    const { onDataChange } = selectAllAndDelete(DEFAULT_MAX_WRITE_CELLS / 2);
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });

  it("refuses a selection one row over the default cap whole, warns, and announces", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { onDataChange, state } = selectAllAndDelete(DEFAULT_MAX_WRITE_CELLS / 2 + 1);
    expect(onDataChange).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[data-grid] Delete changed nothing: it covers 200002 cells, more than maxWriteCells (200000). Select fewer cells, or raise maxWriteCells.");
    expect(state.liveAnnouncement).toMatchObject({ kind: "tooManyCells", count: 200_002 });
  });

  it("follows the maxWriteCells prop, and Infinity lifts the cap", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(selectAllAndDelete(3, { maxWriteCells: 5 }).onDataChange).not.toHaveBeenCalled();
    expect(selectAllAndDelete(3, { maxWriteCells: 6 }).onDataChange).toHaveBeenCalledTimes(1);
    expect(selectAllAndDelete(DEFAULT_MAX_WRITE_CELLS / 2 + 1, { maxWriteCells: Infinity }).onDataChange).toHaveBeenCalledTimes(1);
  });
});
