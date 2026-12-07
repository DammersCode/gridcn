import { vi, describe, expect, it } from "vitest";
import { CompactSelection, compactSelectionFromRuns, type CompactSelectionSlice } from "./compact-selection";
import { extendSelection, type ExtendDirection } from "./extend-selection";
import { offsetSelectionForRows } from "./offset-selection-for-rows";
import { remapSelectionRows } from "./remap-selection-rows";
import { colRangesContain, selectedColRangesForRow } from "./selected-col-ranges-for-row";
import type { GridRect, GridSelection } from "../types";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const UNIVERSE = 6;
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
const subsets = (n: number) => range(0, 1 << n).map((mask) => range(0, n).filter((i) => (mask & (1 << i)) !== 0));
const sorted = (members: Iterable<number>) => [...new Set(members)].sort((a, b) => a - b);

/** Sorted, non-empty, and neither touching nor overlapping: `equals` and `hasAll` read one slice per run of members. */
function expectCanonical(runs: readonly CompactSelectionSlice[], label: string) {
  let previousEnd = -Infinity;
  for (const [start, end] of runs) {
    if (!(start < end && start > previousEnd)) throw new Error(`${label}: runs ${JSON.stringify(runs)} are not canonical`);
    previousEnd = end;
  }
}

function expectSet(selection: CompactSelection, model: readonly number[], label: string) {
  expectCanonical(selection.runs(), label);
  expect(selection.toArray(), label).toEqual(model);
  expect([...selection], label).toEqual(model);
  expect(selection.length, label).toBe(model.length);
  expect(selection.first(), label).toBe(model[0]);
  expect(selection.last(), label).toBe(model[model.length - 1]);
  expect(selection.equals(CompactSelection.fromArray(model)), label).toBe(true);
}

function permutations(n: number): number[][] {
  if (n === 0) return [[]];
  return permutations(n - 1).flatMap((rest) => range(0, n).map((at) => [...rest.slice(0, at), n - 1, ...rest.slice(at)]));
}

const rowsOnly = (rows: readonly number[]): GridSelection => ({ current: null, rows: CompactSelection.fromArray(rows), columns: CompactSelection.empty() });
const rectRows = (rect: GridRect) => range(rect.y, rect.y + rect.height);

describe("CompactSelection keeps one canonical form (every subset of 6 indices, every single operation)", () => {
  it("add, remove, and offset give the members of a Set model as sorted, merged, non-empty runs", () => {
    let cases = 0;
    for (const members of subsets(UNIVERSE)) {
      const selection = CompactSelection.fromArray(members);
      expectSet(selection, members, `fromArray ${members}`);
      for (let start = -1; start <= UNIVERSE + 1; start++) {
        for (let end = -1; end <= UNIVERSE + 1; end++) {
          const span = range(start, end);
          expectSet(selection.add([start, end]), sorted([...members, ...span]), `${members} add [${start},${end})`);
          expectSet(selection.remove([start, end]), members.filter((m) => !span.includes(m)), `${members} remove [${start},${end})`);
          expect(selection.hasAll([start, end]), `${members} hasAll [${start},${end})`).toBe(span.every((m) => members.includes(m)));
          cases += 3;
        }
        expectSet(selection.add(start), sorted([...members, start]), `${members} add ${start}`);
        expectSet(selection.remove(start), members.filter((m) => m !== start), `${members} remove ${start}`);
        expect(selection.hasIndex(start)).toBe(members.includes(start));
        cases += 3;
      }
      for (let delta = -UNIVERSE - 1; delta <= UNIVERSE + 1; delta++) {
        expectSet(selection.offset(delta), members.map((m) => m + delta).filter((m) => m >= 0), `${members} offset ${delta}`);
        cases++;
      }
    }
    expect(cases).toBe(64 * (81 * 3 + 9 * 3 + 15));
  });

  it("equals is true exactly for equal member sets (all pairs of subsets of 5 indices built along different paths)", () => {
    const all = subsets(5);
    for (const a of all) {
      // built one index at a time from the top, so the slices merge instead of arriving sorted
      const left = [...a].reverse().reduce((selection, index) => selection.add(index), CompactSelection.empty());
      for (const b of all) {
        const carved = range(0, 5).filter((i) => !b.includes(i)).reduce((selection, index) => selection.remove(index), CompactSelection.fromSingleSelection([0, 5]));
        expect(left.equals(carved), `${a} vs ${b}`).toBe(a.join() === b.join());
      }
    }
  });

  it("builds the canonical form from any list of up to 3 runs with ends in 0..4", () => {
    const ends = range(0, 5).flatMap((start) => range(0, 5).map((end): CompactSelectionSlice => [start, end]));
    let cases = 0;
    const check = (runs: CompactSelectionSlice[]) => {
      expectSet(compactSelectionFromRuns(runs), sorted(runs.flatMap(([start, end]) => range(start, end))), JSON.stringify(runs));
      cases++;
    };
    check([]);
    for (const a of ends) {
      check([a]);
      for (const b of ends) {
        check([a, b]);
        for (const c of ends) check([a, b, c]);
      }
    }
    expect(cases).toBe(1 + 25 + 625 + 15625);
  });
});

describe("selectedColRangesForRow (every row subset, column subset and range over a 3 x 4 grid)", () => {
  it("covers exactly the selected columns of the row, as sorted merged ranges", () => {
    const cols = 4;
    for (const columns of subsets(cols)) {
      for (const rowChecked of [false, true]) {
        for (let x = 0; x < cols; x++) {
          for (let width = 1; x + width <= cols; width++) {
            for (const stackX of [0, 2]) {
              const selection: GridSelection = {
                current: { cell: { col: x, row: 0 }, range: { x, y: 0, width, height: 2 }, rangeStack: [{ x: stackX, y: 1, width: 2, height: 2 }] },
                rows: CompactSelection.fromArray(rowChecked ? [1] : []),
                columns: CompactSelection.fromArray(columns),
              };
              for (let row = 0; row < 3; row++) {
                const ranges = selectedColRangesForRow(selection, row, cols);
                expectCanonical(ranges, `row ${row}`);
                const expected = range(0, cols).filter((col) => (rowChecked && row === 1) || columns.includes(col) || (row < 2 && col >= x && col < x + width) || (row >= 1 && col >= stackX && col < stackX + 2));
                expect(range(0, cols).filter((col) => colRangesContain(ranges, col))).toEqual(expected);
              }
            }
          }
        }
      }
    }
  });
});

describe("remapSelectionRows (every permutation of up to 5 rows)", () => {
  it("moves the row channel to the image of its rows", () => {
    let cases = 0;
    for (let count = 0; count <= 5; count++) {
      for (const newIndexOf of permutations(count)) {
        for (const rows of subsets(count)) {
          const next = remapSelectionRows(rowsOnly(rows), newIndexOf);
          expectSet(CompactSelection.adopt(next.rows), sorted(rows.map((row) => newIndexOf[row] ?? -1)), `${rows} by ${newIndexOf}`);
          cases++;
        }
      }
    }
    expect(cases).toBe(1 + 2 + 8 + 48 + 384 + 3840);
  });

  it("keeps the cursor inside its range, keeps a range whose rows land contiguous, and collapses any other onto the cursor", () => {
    const count = 5;
    let kept = 0;
    let collapsed = 0;
    for (const newIndexOf of permutations(count)) {
      for (let y = 0; y < count; y++) {
        for (let height = 1; y + height <= count; height++) {
          for (let cursor = y; cursor < y + height; cursor++) {
            for (let stackY = 0; stackY < count; stackY++) {
              for (let stackHeight = 1; stackY + stackHeight <= count; stackHeight++) {
                const primary = { x: 1, y, width: 2, height };
                const stacked = { x: 0, y: stackY, width: 1, height: stackHeight };
                const next = remapSelectionRows({ current: { cell: { col: 1, row: cursor }, range: primary, rangeStack: [stacked] }, rows: CompactSelection.empty(), columns: CompactSelection.empty() }, newIndexOf).current;
                if (!next) throw new Error("the cursor is gone");
                const image = (rect: GridRect) => sorted(rectRows(rect).map((row) => newIndexOf[row] ?? -1));
                const contiguous = (rows: readonly number[]) => (rows[rows.length - 1] ?? 0) - (rows[0] ?? 0) + 1 === rows.length;
                if (next.cell.row !== newIndexOf[cursor] || !rectRows(next.range).includes(next.cell.row)) throw new Error(`cursor ${cursor} left its range under ${newIndexOf}`);
                if (contiguous(image(primary))) {
                  kept++;
                  expect(next.range).toEqual({ ...primary, y: image(primary)[0] });
                  expect(next.rangeStack).toEqual(contiguous(image(stacked)) ? [{ ...stacked, y: image(stacked)[0] }] : []);
                } else {
                  collapsed++;
                  expect(next.range).toEqual({ x: 1, y: next.cell.row, width: 1, height: 1 });
                  expect(next.rangeStack).toEqual([]);
                }
              }
            }
          }
        }
      }
    }
    expect(kept + collapsed).toBe(120 * 35 * 15);
    expect(collapsed).toBeGreaterThan(0);
  });
});

describe("offsetSelectionForRows (every row subset and rect of 6 rows, every insert and delete of up to 7 rows)", () => {
  const count = 6;
  /** Where view row `row` sits after the splice; null for a deleted row. */
  const moved = (row: number, atIndex: number, delta: number): number | null => (row < atIndex ? row : delta < 0 && row < atIndex - delta ? null : row + delta);

  it("shifts the checked rows at and after an insert and keeps the ones before it", () => {
    for (const rows of subsets(count)) {
      for (let atIndex = 0; atIndex <= count; atIndex++) {
        for (let delta = 1; delta <= 7; delta++) {
          const next = offsetSelectionForRows(rowsOnly(rows), atIndex, delta);
          expectSet(CompactSelection.adopt(next.rows), rows.map((row) => (row < atIndex ? row : row + delta)), `${rows} insert ${delta} at ${atIndex}`);
        }
      }
    }
  });

  it("keeps a rect on its rows through an insert and a delete: it grows by the rows inserted inside it and loses only its own deleted rows", () => {
    let cases = 0;
    for (let y = 0; y < count; y++) {
      for (let height = 1; y + height <= count; height++) {
        for (let atIndex = 0; atIndex <= count; atIndex++) {
          for (let delta = -7; delta <= 7; delta++) {
            if (delta === 0) continue;
            const rect = { x: 0, y, width: 1, height };
            const next = offsetSelectionForRows({ current: { cell: { col: 0, row: y }, range: rect, rangeStack: [rect] }, rows: CompactSelection.empty(), columns: CompactSelection.empty() }, atIndex, delta).current;
            const survivors = rectRows(rect).flatMap((row) => moved(row, atIndex, delta) ?? []);
            const insertedInside = delta > 0 && atIndex > y && atIndex < y + height ? delta : 0;
            const label = `rows ${y}..${y + height - 1}, ${delta} at ${atIndex}`;
            expect(next?.range.height, label).toBe(survivors.length + insertedInside);
            if (survivors.length > 0) expect(next?.range.y, label).toBe(survivors[0]);
            expect(next?.rangeStack, label).toEqual([next?.range]);
            cases++;
          }
        }
      }
    }
    expect(cases).toBe(21 * 7 * 14);
  });

  // The store calls this for inserts only. A delete checks the row that slides into the deleted span when a deleted row was checked.
  it.fails("drops a checked row that a delete removes, instead of checking the row that takes its place", () => {
    const next = offsetSelectionForRows(rowsOnly([1]), 1, -1);
    expect(next.rows.toArray()).toEqual([]);
  });
});

describe("extendSelection (every range of a 4 x 4 grid with the cursor on one of its corners, every direction, by one cell and to the edge)", () => {
  const size = 4;
  const directions: ExtendDirection[] = ["up", "down", "left", "right"];
  const opposite: Record<ExtendDirection, ExtendDirection> = { up: "down", down: "up", left: "right", right: "left" };

  it("keeps the range inside the grid and around the cursor, moves one edge by one cell, and the opposite direction undoes it", () => {
    let grown = 0;
    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        for (let width = 1; x + width <= size; width++) {
          for (let height = 1; y + height <= size; height++) {
            for (const cell of [{ col: x, row: y }, { col: x + width - 1, row: y }, { col: x, row: y + height - 1 }, { col: x + width - 1, row: y + height - 1 }]) {
              const range = { x, y, width, height };
              const selection: GridSelection = { current: { cell, range, rangeStack: [] }, rows: CompactSelection.empty(), columns: CompactSelection.empty() };
              for (const direction of directions) {
                for (const toEdge of [false, true]) {
                  const next = extendSelection(selection, direction, { rowCount: size, colCount: size, toEdge });
                  const after = next.current?.range ?? range;
                  const label = `${JSON.stringify(range)} cursor ${JSON.stringify(cell)} ${direction}${toEdge ? " to edge" : ""}`;
                  expect(next.current?.cell, label).toEqual(cell);
                  if (after.x < 0 || after.y < 0 || after.x + after.width > size || after.y + after.height > size || !rectRows(after).includes(cell.row) || cell.col < after.x || cell.col >= after.x + after.width) throw new Error(`${label}: ${JSON.stringify(after)}`);
                  if (toEdge) continue;
                  const cells = after.width * after.height - width * height;
                  const vertical = direction === "up" || direction === "down";
                  expect(Math.abs(cells), label).toBe(next === selection ? 0 : vertical ? width : height);
                  if (next === selection) continue;
                  grown++;
                  expect(extendSelection(next, opposite[direction], { rowCount: size, colCount: size }).current?.range, label).toEqual(range);
                }
              }
            }
          }
        }
      }
    }
    expect(grown).toBeGreaterThan(0);
  });
});
