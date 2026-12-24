import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cellTypes, type AnyColumnDef, type GridSelection } from "@/registry/default/blocks/data-grid/data-grid";
import { selectionContainsCell } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { CompactSelection } from "@/registry/default/blocks/data-grid/selection/compact-selection";
import { planReplace, type ReplaceState } from "./plan-replace";

const COLUMNS = 4;
const visibleColumns: AnyColumnDef[] = Array.from({ length: COLUMNS }, (_, i) => ({ id: `c${i}`, header: `C${i}`, accessorKey: `c${i}` }));

type Row = { id: string } & Record<string, string>;
const rowsOf = (count: number): (Row | undefined)[] => Array.from({ length: count }, (_, row) => ({ id: `r${row}`, c0: "foo", c1: "bar", c2: "foo foo", c3: "foo" }));
const lines = (indexes: readonly number[]) => indexes.reduce((all, index) => all.add(index), CompactSelection.empty());

const stateOf = (data: readonly (Row | undefined)[], selection: GridSelection, onRowId: () => void = () => {}): ReplaceState => ({
  data,
  viewIndex: data.map((_, i) => i).reverse(),
  visibleColumns,
  cellTypes: cellTypes as ReplaceState["cellTypes"],
  getRowId: (row) => (onRowId(), (row as Row).id),
  selection,
});

const rectArb = fc.record({ x: fc.integer({ min: 0, max: 5 }), y: fc.integer({ min: 0, max: 14 }), width: fc.integer({ min: 1, max: 4 }), height: fc.integer({ min: 1, max: 6 }) });
const selectionArb: fc.Arbitrary<GridSelection> = fc
  .record({ rects: fc.array(rectArb, { maxLength: 3 }), rows: fc.array(fc.integer({ min: 0, max: 14 }), { maxLength: 3 }), columns: fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 1 }) })
  .map(({ rects: [range, ...rangeStack], rows, columns }) => ({
    current: range ? { cell: { col: range.x, row: range.y }, range, rangeStack } : null,
    rows: lines(rows),
    columns: lines(columns),
  }));

describe("planReplace in the selection", () => {
  it("replaces the hits of the whole view that lie in the selection, in the same order", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), selectionArb, fc.option(fc.integer({ min: 0, max: 11 })), (count, selection, hole) => {
        const data = rowsOf(count);
        if (hole !== null && hole < count) data[hole] = undefined;
        const state = stateOf(data, selection);
        const inSelection = ({ rowId, columnId }: { rowId: string; columnId: string }) =>
          selectionContainsCell(selection, { row: count - 1 - Number(rowId.slice(1)), col: Number(columnId.slice(1)) });
        expect(planReplace(state, "foo", "x", { scope: "selection" }).patches).toEqual(planReplace(state, "foo", "x").patches.filter(inSelection));
      }),
      { numRuns: 1_000 },
    );
  });

  it("reads only the rows from the first to the last selected row", () => {
    let read = 0;
    const range = { x: 0, y: 40, width: 1, height: 20 };
    const selection: GridSelection = { current: { cell: { col: 0, row: 40 }, range, rangeStack: [] }, rows: CompactSelection.empty(), columns: CompactSelection.empty() };
    const plan = planReplace(stateOf(rowsOf(10_000), selection, () => void read++), "foo", "x", { scope: "selection" });
    expect(plan.patches).toHaveLength(20);
    expect(read).toBe(20);
  });
});
