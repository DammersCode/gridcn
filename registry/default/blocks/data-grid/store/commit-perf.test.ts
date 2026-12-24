import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { cellTypes } from "../cell-types/cell-types";
import { computeCellPatchBatch, computeRowEditsBatch } from "./commit";
import { createRowIndexCache } from "./row-index";
import { fastestRatio, plainRowWrites } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import type { DataGridStoreState } from "./types";

const ROW_COUNT = 100_000;
const WRITE_COUNT = 200_000;

type WideRow = { [key: string]: number | string | undefined } & { id: string };

type Write = { viewRowIndex: number; columnId: string; value: unknown };

function makeState(columns: readonly ColumnDef<WideRow, unknown>[], rows: WideRow[]): DataGridStoreState {
  return {
    data: rows,
    columns,
    visibleColumns: columns,
    viewIndex: rows.map((_, i) => i),
    getRowId: (row: WideRow) => row.id,
    cellTypes: cellTypes as unknown as DataGridStoreState["cellTypes"],
  } as unknown as DataGridStoreState;
}

function makeWideRows(count: number): WideRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `row-${i}` }));
}

function makeMutatingColumns(count: number): readonly ColumnDef<WideRow, unknown>[] {
  return Array.from({ length: count }, (_, column) => ({
    id: `c${column}`,
    header: `C${column}`,
    accessorKey: `c${column}`,
    type: "number",
  }));
}

function makeMutatingWrites(columnCount: number): Write[] {
  const writes: Write[] = [];
  for (let write = 0; write < WRITE_COUNT; write++) {
    writes.push({
      viewRowIndex: write % ROW_COUNT,
      columnId: `c${write % columnCount}`,
      value: write + 1,
    });
  }
  return writes;
}

function makeMutatingRows(columnCount: number, rowCount = ROW_COUNT): WideRow[] {
  return Array.from({ length: rowCount }, (_, row) => {
    const entry: WideRow = { id: `row-${row}` };
    for (let column = 0; column < columnCount; column++) {
      entry[`c${column}`] = row;
    }
    return entry;
  });
}

describe("batch writes to wide rows", () => {
  it.each(["edits", "patches"])("copies a 500-column row once for all its %s", (kind) => {
    const makeBatch = (rowCount: number, columnCount: number) => {
      const columns = makeMutatingColumns(columnCount);
      const rows = makeMutatingRows(columnCount, rowCount);
      const writes = rows.flatMap((_, row) => columns.map((column) => ({ viewRowIndex: row, columnId: column.id, value: -1 })));
      const s = { ...makeState(columns, rows), saveStatus: new Map() } as unknown as DataGridStoreState;
      const patches = writes.map(({ viewRowIndex, columnId, value }) => ({ rowId: `row-${viewRowIndex}`, columnId, value }));
      const rowIndex = new Map(rows.map((row, i) => [row.id, i]));
      return () => (kind === "edits" ? computeRowEditsBatch(s, writes) : computeCellPatchBatch(s, patches, rowIndex, true));
    };
    // the same 20,000 cells; one copy per cell makes the wide batch about 50 times slower
    const { ratio } = fastestRatio(makeBatch(40, 500), makeBatch(1000, 20));
    expect(ratio).toBeLessThan(15);
  }, 60_000);
});

describe("computeRowEditsBatch perf (100k rows)", () => {
  it("keeps a 200k-write mutating batch within a few same-run row copies", () => {
    const columnCount = 20;
    const columns = makeMutatingColumns(columnCount);
    const rows = makeMutatingRows(columnCount);
    const writes = makeMutatingWrites(columnCount);
    const s = makeState(columns, rows);

    let accepted = 0;
    // The floor: one new row object per write, as the batch allocates.
    const plainWrites = writes.map((write) => ({ index: write.viewRowIndex, key: write.columnId, value: write.value }));
    const copyRows = () => plainRowWrites(rows, plainWrites);
    const ms = fastestRatio(() => (accepted = computeRowEditsBatch(s, writes)?.ops.length ?? 0), copyRows);
    expect(accepted).toBe(ROW_COUNT);
    // Under coverage, idle and next to 16 busy processes: 1.59-1.86, and a batch timed twice 3.11-4.57.
    expect(ms.ratio, `commit ${ms.subjectMs.toFixed(0)} ms, row copies ${ms.referenceMs.toFixed(0)} ms`).toBeLessThan(2.4);
  }, 60_000);

  it("reads each written row id once in a patch batch, within a few same-run row copies", () => {
    const columnCount = 20;
    const columns = makeMutatingColumns(columnCount);
    const rows = makeMutatingRows(columnCount);
    const writes = makeMutatingWrites(columnCount);
    let idReads = 0;
    const s = { ...makeState(columns, rows), getRowId: (row: WideRow) => (idReads++, row.id), saveStatus: new Map(), readOnly: false } as unknown as DataGridStoreState;
    const rowIndex = new Map(rows.map((row, i) => [row.id, i]));
    const patches = writes.map((write) => ({ rowId: `row-${write.viewRowIndex}`, columnId: write.columnId, value: write.value }));
    const plainWrites = writes.map((write) => ({ index: write.viewRowIndex, key: write.columnId, value: write.value }));
    let opCount = 0;
    const patchBatch = () => {
      idReads = 0;
      opCount = computeCellPatchBatch(s, patches, rowIndex, true, "edit").ops.length;
    };
    const ms = fastestRatio(patchBatch, () => plainRowWrites(rows, plainWrites));
    expect(opCount).toBe(ROW_COUNT);
    // one read per written row: the rename check runs per row, not per cell
    expect(idReads).toBe(ROW_COUNT);
    // Under coverage, idle and next to 16 busy processes: 2.11-2.38, and a batch timed twice 4.02-5.47.
    expect(ms.ratio, `patches ${ms.subjectMs.toFixed(0)} ms, row copies ${ms.referenceMs.toFixed(0)} ms`).toBeLessThan(3.1);
  }, 60_000);

  it("refuses a patch batch that gives every row one id in linear time: a few reads of each patch, within a gross bound of an accepted batch", () => {
    const count = 20_000;
    const columns: readonly ColumnDef<WideRow, unknown>[] = [{ id: "id", header: "Id", accessorKey: "id" }, { id: "name", header: "Name", accessorKey: "name" }];
    const rows = makeWideRows(count);
    const s = { ...makeState(columns, rows), saveStatus: new Map(), readOnly: false, dataWrite: { rowIndexCache: createRowIndexCache() } } as unknown as DataGridStoreState;
    const rowIndex = new Map(rows.map((row, i) => [row.id, i]));
    let rowIdReads = 0;
    const patches = rows.map((row) => ({ get rowId() { return (rowIdReads++, row.id); }, columnId: "id", value: "same" }));
    const batch = computeCellPatchBatch(s, patches, rowIndex, true, "edit");
    expect(batch.ops).toHaveLength(1);
    expect(batch.skipped).toHaveLength(count - 1);
    // three reads in the patch loop and one to index the refused cells; a scan per refused cell read count² ids
    expect(rowIdReads).toBeLessThanOrEqual(4 * count);
    const plain = rows.map((row) => ({ rowId: row.id, columnId: "id", value: "same" }));
    const named = rows.map((row) => ({ rowId: row.id, columnId: "name", value: "same" }));
    const ms = fastestRatio(() => computeCellPatchBatch(s, plain, rowIndex, true, "edit"), () => computeCellPatchBatch(s, named, rowIndex, true, "edit"));
    // Bounds the skipped-patch bookkeeping, which reads no ids: clean 1.6-1.8 here and 6.6 on Linux, a quadratic skip check 72.
    expect(ms.ratio, `refusals ${ms.subjectMs.toFixed(0)} ms, accepted ${ms.referenceMs.toFixed(0)} ms`).toBeLessThan(25);
  }, 60_000);

  it("keeps 200k no-op writes column-count independent (Map lookup, not a per-write .find)", () => {
    const makeFixtures = (columnCount: number) => {
      const columns = Array.from({ length: columnCount }, (_, column) => ({
        id: `l${column}`,
        header: `L${column}`,
        accessorKey: `l${column}`,
      }));
      const rows = makeWideRows(ROW_COUNT);
      const writes: Write[] = Array.from({ length: WRITE_COUNT }, (_, write) => ({
        viewRowIndex: write % ROW_COUNT,
        columnId: `l${columnCount - 1}`,
        value: undefined,
      }));
      return { s: makeState(columns, rows), writes };
    };

    const narrow = makeFixtures(20);
    const wide = makeFixtures(200);

    expect(computeRowEditsBatch(narrow.s, narrow.writes)).toBeNull();
    expect(computeRowEditsBatch(wide.s, wide.writes)).toBeNull();

    const iterations = 5;
    const narrowStart = performance.now();
    for (let i = 0; i < iterations; i++) computeRowEditsBatch(narrow.s, narrow.writes);
    const narrowMs = (performance.now() - narrowStart) / iterations;

    const wideStart = performance.now();
    for (let i = 0; i < iterations; i++) computeRowEditsBatch(wide.s, wide.writes);
    const wideMs = (performance.now() - wideStart) / iterations;

    console.log(
      `commit no-op 100k rows / 200k writes: 20 cols ${narrowMs.toFixed(2)}ms, 200 cols ${wideMs.toFixed(2)}ms`,
    );
    // One Map hit per write: cost scales with write count, not column count. A per-write `.find`
    // across 200 columns is ~10× the 20-column cost; comparing both on the same machine is
    // machine-independent, so a slow CI runner can't trip it.
    expect(wideMs).toBeLessThan(narrowMs * 3);
  }, 30_000);
});
