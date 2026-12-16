import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MAX_WRITE_CELLS } from "../store/write-cap";
import { textAccessorFor } from "../store/text-accessor";
import type { ColumnDef } from "../types";
import { cellTypes } from "../cell-types/cell-types";
import { emptySelection, selectCell as selectCellPure } from "../selection";
import { CompactSelection } from "../selection/compact-selection";
import { buildPasteWrites as buildPasteWritesRaw, pasteText, resolvePasteTarget, targetHeight, tileToSelection } from "./use-grid-clipboard";
import { resolveCopyScope, serializeCopyScope, serializeRect } from "./copy-scope";
import type { ViewCoord } from "../types";
import type { ApplyCellUpdatesOptions } from "../store/action-types";
import type { BulkWrite } from "../validation/validate-batch";
import type { DataGridActions, DataGridStoreState } from "../store";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/date-time-cell-type";
import { lookupCellType } from "@/registry/default/blocks/data-grid-lookup/lookup-cell-type";
import type { LookupOptions } from "@/registry/default/blocks/data-grid-lookup/lookup-model";

/** Asserts the sync contract while calling: a sync-only column set must never return a Promise. */
function buildPasteWrites(s: DataGridStoreState, cells: string[][], target: ViewCoord): BulkWrite[] {
  const resolution = buildPasteWritesRaw(s, cells, target);
  if (resolution instanceof Promise) throw new Error("expected a synchronous result");
  return resolution.writes;
}

type Row = { id: string; name: string; qty: number | null };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

const readOnlyColumns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", readOnly: true },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

function rows(): Row[] {
  return [
    { id: "1", name: "a", qty: 1 },
    { id: "2", name: "b", qty: 2 },
    { id: "3", name: "c", qty: 3 },
    { id: "4", name: "d", qty: 4 },
  ];
}

/** Minimal fake store state — clipboard helpers only read data/viewIndex/visibleColumns/cellTypes/selection/processX. */
function fakeState(overrides: Partial<DataGridStoreState> = {}): DataGridStoreState {
  const data = overrides.data ?? rows();
  return {
    data,
    columns,
    visibleColumns: columns,
    viewIndex: data.map((_, i) => i),
    getRowId: (r: Row) => r.id,
    cellTypes: cellTypes as unknown as DataGridStoreState["cellTypes"],
    selection: emptySelection(),
    ...overrides,
  } as unknown as DataGridStoreState;
}

describe("clipboard override contexts", () => {
  it("processCellForClipboard receives the cell type's own text", () => {
    const processCellForClipboard = vi.fn((_value: unknown, ctx: { text: string }) => ctx.text + "!");
    const s = fakeState({ processCellForClipboard });
    expect(serializeRect(s, { x: 0, y: 0, width: 2, height: 1 })).toEqual([["a!", "1!"]]);
  });

  it("processCellFromClipboard receives the column's own parser", () => {
    const processCellFromClipboard = vi.fn((text: string, ctx: { fromText: (t: string) => unknown }) => ctx.fromText(text));
    const s = fakeState({ processCellFromClipboard });
    const resolution = buildPasteWritesRaw(s, [["x", "9"]], { col: 0, row: 0 });
    if (resolution instanceof Promise) throw new Error("expected a synchronous result");
    expect(resolution.writes).toEqual([
      { viewRowIndex: 0, columnId: "name", value: "x" },
      { viewRowIndex: 0, columnId: "qty", value: 9 },
    ]);
  });
});

describe("buildPasteWrites with a throwing fromText", () => {
  it("rejects the cell and keeps the rest of the paste", () => {
    const throwingNumber = { ...cellTypes["number"], fromText: () => { throw new Error("boom"); } };
    const s = fakeState({ cellTypes: { ...cellTypes, number: throwingNumber } as unknown as DataGridStoreState["cellTypes"] });
    const resolution = buildPasteWritesRaw(s, [["x", "9"]], { col: 0, row: 0 });
    if (resolution instanceof Promise) throw new Error("expected a synchronous result");
    expect(resolution.writes).toEqual([{ viewRowIndex: 0, columnId: "name", value: "x" }]);
    expect(resolution.rejected.map((cell) => cell.columnId)).toEqual(["qty"]);
  });
});

describe("buildPasteWrites with unreadable date and checkbox text", () => {
  it.each(["31.12.2026", "tomorrow", "2026-02-30"])("rejects %s for a date and maybe for a checkbox, and keeps a blank date as a clear", (text) => {
    const typed = [{ id: "due", header: "Due", accessorKey: "name", type: "date" }, { id: "done", header: "Done", accessorKey: "qty", type: "checkbox" }] as const;
    const s = fakeState({ columns: typed, visibleColumns: typed });
    const resolution = buildPasteWritesRaw(s, [[text, "maybe"], ["", "no"]], { col: 0, row: 0 });
    if (resolution instanceof Promise) throw new Error("expected a synchronous result");
    expect(resolution.rejected.map((cell) => [cell.viewRowIndex, cell.columnId])).toEqual([[0, "due"], [0, "done"]]);
    expect(resolution.writes).toEqual([{ viewRowIndex: 1, columnId: "due", value: null }, { viewRowIndex: 1, columnId: "done", value: false }]);
  });
});

describe("buildPasteWrites under validationMode warn", () => {
  it("rejects text the cell type cannot parse instead of writing undefined", () => {
    const warnColumns = [columns[0]!, { ...columns[1]!, validationMode: "warn" as const }];
    const s = fakeState({ columns: warnColumns as never, visibleColumns: warnColumns as never });
    const resolution = buildPasteWritesRaw(s, [["x", "abc"]], { col: 0, row: 0 });
    if (resolution instanceof Promise) throw new Error("expected a synchronous result");
    expect(resolution.writes).toEqual([{ viewRowIndex: 0, columnId: "name", value: "x" }]);
    expect(resolution.rejected.map((cell) => cell.columnId)).toEqual(["qty"]);
    expect(resolution.warnings).toEqual([]);
  });
});

describe("buildPasteWrites with a throwing processCellFromClipboard", () => {
  const nullProto = Object.assign(Object.create(null), { a: 1 });
  const thrown: [string, () => unknown][] = [
    ["ctx.fromText on text the number type rejects", () => "abc"],
    ["a string", () => { throw "boom"; }],
    ["an Error", () => { throw new Error("boom"); }],
    ["a null-prototype object", () => { throw nullProto; }],
    ["a Symbol", () => { throw Symbol("boom"); }],
    ["a rejected promise", () => Promise.reject(new Error("boom"))],
  ];
  it.each(thrown)("rejects only that cell when the hook throws %s", async (label, thrower) => {
    const processCellFromClipboard = (text: string, ctx: { fromText: (t: string) => unknown }) =>
      text === "bad" ? (label.startsWith("ctx.") ? ctx.fromText("abc") : thrower()) : ctx.fromText(text);
    const s = fakeState({ processCellFromClipboard });
    const resolution = await buildPasteWritesRaw(s, [["x", "9"], ["y", "bad"], ["z", "7"]], { col: 0, row: 0 });
    expect(resolution.writes.map((w) => w.value)).toEqual(["x", 9, "y", "z", 7]);
    expect(resolution.rejected.map((cell) => [cell.viewRowIndex, cell.columnId])).toEqual([[1, "qty"]]);
  });
});

describe("buildPasteWrites with a column maxLength", () => {
  it("a paste over the column maxLength is rejected", () => {
    const longColumns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "longText", options: { maxLength: 3 } }];
    const s = fakeState({ columns: longColumns, visibleColumns: longColumns } as unknown as Partial<DataGridStoreState>);
    const resolution = buildPasteWritesRaw(s, [["abcd"], ["abc"]], { col: 0, row: 0 });
    if (resolution instanceof Promise) throw new Error("expected a synchronous result");
    expect(resolution.writes).toEqual([{ viewRowIndex: 1, columnId: "name", value: "abc" }]);
    expect(resolution.rejected.map((cell) => cell.columnId)).toEqual(["name"]);
  });
});

describe("resolveCopyScope", () => {
  it("returns the primary range when a range selection exists", () => {
    const s = fakeState({ selection: selectCellPure({ col: 1, row: 0 }) });
    expect(resolveCopyScope(s)).toEqual({ kind: "rect", rect: { x: 1, y: 0, width: 1, height: 1 } });
  });

  it("ignores the range stack — scope is the primary range only", () => {
    const base = selectCellPure({ col: 0, row: 0 });
    const s = fakeState({
      selection: { ...base, current: { ...base.current!, rangeStack: [{ x: 1, y: 1, width: 1, height: 1 }] } },
    });
    expect(resolveCopyScope(s)).toEqual({ kind: "rect", rect: { x: 0, y: 0, width: 1, height: 1 } });
  });

  it("falls back to the selected rows' runs when there is no range", () => {
    const s = fakeState({ selection: { ...emptySelection(), rows: CompactSelection.fromArray([1, 2]) } });
    expect(resolveCopyScope(s)).toEqual({ kind: "rows", rows: [[1, 3]] });
  });

  it("falls back to the selected columns' member list when there is no range or row selection", () => {
    const s = fakeState({ selection: { ...emptySelection(), columns: CompactSelection.fromArray([1]) } });
    expect(resolveCopyScope(s)).toEqual({ kind: "columns", columns: [1] });
  });

  it("keeps disjoint row members separate, not a min..max bounding range", () => {
    const s = fakeState({ selection: { ...emptySelection(), rows: CompactSelection.fromArray([0, 3]) } });
    expect(resolveCopyScope(s)).toEqual({ kind: "rows", rows: [[0, 1], [3, 4]] });
  });

  it("returns null when nothing is selected", () => {
    expect(resolveCopyScope(fakeState())).toBeNull();
  });
});

describe("serializeRect", () => {
  it("serializes cells via each column's cell type toText", () => {
    const s = fakeState();
    expect(serializeRect(s, { x: 0, y: 0, width: 2, height: 2 })).toEqual([
      ["a", "1"],
      ["b", "2"],
    ]);
  });

  it("uses processCellForClipboard when provided", () => {
    const s = fakeState({ processCellForClipboard: (value) => `<${String(value)}>` });
    expect(serializeRect(s, { x: 0, y: 0, width: 1, height: 1 })).toEqual([["<a>"]]);
  });
});

describe("serializeRect with a throwing cell type", () => {
  it("copies the safe value text instead of throwing", () => {
    const throwing = { ...cellTypes.text, toText: () => { throw new Error("hostile"); } };
    const s = fakeState({ cellTypes: { ...cellTypes, text: throwing } as never });
    expect(serializeRect(s, { x: 0, y: 0, width: 1, height: 2 })).toEqual([["a"], ["b"]]);
  });
});

describe("serialize with a throwing processCellForClipboard or accessorFn", () => {
  it("copies the cell's own text for a hook throw and empty text for a read throw", async () => {
    const processCellForClipboard = (value: unknown, ctx: { text: string }) => {
      if (value === "b") throw new Error("hook");
      return ctx.text + "!";
    };
    const readColumns = [columns[0]!, { id: "qty", header: "Qty", accessorFn: (row: Row) => { if (row.id === "1") throw new Error("read"); return row.qty; }, type: "number" }];
    const s = fakeState({ processCellForClipboard, columns: readColumns, visibleColumns: readColumns } as Partial<DataGridStoreState>);
    expect(serializeRect(s, { x: 0, y: 0, width: 2, height: 2 })).toEqual([["a!", ""], ["b", "2!"]]);
    expect(serializeCopyScope(s, { kind: "rows", rows: [[0, 2]] })).toEqual([["a!", ""], ["b", "2!"]]);
    await new Promise((resolve) => setTimeout(resolve));
  });
});

describe("serializeCopyScope", () => {
  it("serializes a rect scope like serializeRect", () => {
    const s = fakeState();
    expect(serializeCopyScope(s, { kind: "rect", rect: { x: 0, y: 0, width: 2, height: 1 } })).toEqual([["a", "1"]]);
  });

  it("serializes only the disjoint selected rows, full width, skipping rows in between", () => {
    const s = fakeState({ selection: { ...emptySelection(), rows: CompactSelection.fromArray([0, 3]) } });
    const scope = resolveCopyScope(s)!;
    expect(serializeCopyScope(s, scope)).toEqual([
      ["a", "1"],
      ["d", "4"],
    ]);
  });

  it("serializes only the disjoint selected columns, full height, skipping columns in between", () => {
    const s = fakeState({
      visibleColumns: [
        { id: "name", header: "Name", accessorKey: "name" },
        { id: "mid", header: "Mid", accessorKey: "name" },
        { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
      ] as unknown as DataGridStoreState["visibleColumns"],
      selection: { ...emptySelection(), columns: CompactSelection.fromArray([0, 2]) },
    });
    const scope = resolveCopyScope(s)!;
    expect(serializeCopyScope(s, scope)).toEqual([
      ["a", "1"],
      ["b", "2"],
      ["c", "3"],
      ["d", "4"],
    ]);
  });
});

describe("resolvePasteTarget with a huge row selection", () => {
  it("resolves the lowest of 100,000 checked rows without materializing the channel", () => {
    const checked = CompactSelection.fromSingleSelection([5, 100_005]);
    const toArray = vi.spyOn(checked, "toArray");
    const s = fakeState({ selection: { ...emptySelection(), rows: checked }, activeCell: null });
    expect(resolvePasteTarget(s)).toEqual({ col: 0, row: 5 });
    expect(toArray).not.toHaveBeenCalled();
  });

  it("resolves the lowest selected column without materializing either channel", () => {
    const checked = CompactSelection.fromSingleSelection([0, 100_000]);
    const selectedColumns = CompactSelection.fromArray([3, 1]);
    const rowsToArray = vi.spyOn(checked, "toArray");
    const columnsToArray = vi.spyOn(selectedColumns, "toArray");
    const s = fakeState({ selection: { ...emptySelection(), rows: checked, columns: selectedColumns }, activeCell: null });
    expect(resolvePasteTarget(s)).toEqual({ col: 1, row: 0 });
    expect(rowsToArray).not.toHaveBeenCalled();
    expect(columnsToArray).not.toHaveBeenCalled();
  });
});

describe("resolvePasteTarget", () => {
  it("uses the top-left of current.range when a range selection exists", () => {
    const base = selectCellPure({ col: 0, row: 0 });
    const s = fakeState({
      selection: { ...base, current: { ...base.current!, range: { x: 1, y: 2, width: 2, height: 2 } } },
      activeCell: null,
    });
    expect(resolvePasteTarget(s)).toEqual({ col: 1, row: 2 });
  });

  it("falls back to the selected column at row 0 when there is no range and no activeCell (header click)", () => {
    const s = fakeState({ selection: { ...emptySelection(), columns: CompactSelection.fromArray([1]) }, activeCell: null });
    expect(resolvePasteTarget(s)).toEqual({ col: 1, row: 0 });
  });

  it("falls back to the selected row at col 0 when there is no range and no activeCell (row-marker click)", () => {
    const s = fakeState({ selection: { ...emptySelection(), rows: CompactSelection.fromArray([2]) }, activeCell: null });
    expect(resolvePasteTarget(s)).toEqual({ col: 0, row: 2 });
  });

  it("falls back to activeCell when no selection channel is populated", () => {
    const s = fakeState({ selection: emptySelection(), activeCell: { col: 1, row: 1 } });
    expect(resolvePasteTarget(s)).toEqual({ col: 1, row: 1 });
  });

  it("returns null when nothing is selected and there is no activeCell", () => {
    expect(resolvePasteTarget(fakeState({ selection: emptySelection(), activeCell: null }))).toBeNull();
  });
});

describe("tileToSelection", () => {
  it("tiles a single pasted row down to fill a taller target height", () => {
    expect(tileToSelection([["x", "y"]], 3, 1)).toEqual([
      ["x", "y"],
      ["x", "y"],
      ["x", "y"],
    ]);
  });

  it("repeats a block on both axes when the selection is a whole multiple of it", () => {
    expect(tileToSelection([["a", "b"], ["c", "d"]], 4, 4)).toEqual([
      ["a", "b", "a", "b"],
      ["c", "d", "c", "d"],
      ["a", "b", "a", "b"],
      ["c", "d", "c", "d"],
    ]);
  });

  it("leaves a block untouched when the selection is no whole multiple of it on one axis", () => {
    const square = [["a", "b"], ["c", "d"]];
    expect(tileToSelection(square, 4, 3)).toBe(square);
    const column = [["a"], ["b"]];
    expect(tileToSelection(column, 3, 2)).toBe(column);
    expect(tileToSelection(column, 5, 1)).toBe(column);
    const wide = [["a", "b"]];
    expect(tileToSelection(wide, 1, 3)).toBe(wide);
  });

  it("repeats a single row down a selection of any width", () => {
    expect(tileToSelection([["a", "b"]], 3, 3)).toEqual([["a", "b"], ["a", "b"], ["a", "b"]]);
  });

  it("leaves a ragged block untouched", () => {
    const ragged = [["a", "b"], ["c"]];
    expect(tileToSelection(ragged, 4, 4)).toBe(ragged);
  });

  it("leaves a single row untouched when the target is one cell", () => {
    const cells = [["a"]];
    expect(tileToSelection(cells, 1, 1)).toBe(cells);
  });

  it("stops repeating at the paste cap before it builds the rows", () => {
    const tiled = tileToSelection([["a", "b"]], 1_000_000, 4);
    expect(tiled.length).toBe(DEFAULT_MAX_WRITE_CELLS / 4);
    expect(tiled[0]).toEqual(["a", "b", "a", "b"]);
  });
});

describe("targetHeight", () => {
  it("is 1 for a single-cell selection (anchored expand)", () => {
    const s = fakeState({ selection: selectCellPure({ col: 0, row: 0 }) });
    expect(targetHeight(s)).toBe(1);
  });

  it("is the range height when the selection spans multiple rows", () => {
    const base = selectCellPure({ col: 0, row: 0 });
    const s = fakeState({
      selection: { ...base, current: { ...base.current!, range: { x: 0, y: 0, width: 1, height: 3 } } },
    });
    expect(targetHeight(s)).toBe(3);
  });
});

describe("buildPasteWrites", () => {
  it("writes a rectangular block at the target top-left (anchored expand)", () => {
    const s = fakeState();
    const writes = buildPasteWrites(s, [["x", "9"], ["y", "8"]], { col: 0, row: 1 });
    expect(writes).toEqual([
      { viewRowIndex: 1, columnId: "name", value: "x" },
      { viewRowIndex: 1, columnId: "qty", value: 9 },
      { viewRowIndex: 2, columnId: "name", value: "y" },
      { viewRowIndex: 2, columnId: "qty", value: 8 },
    ]);
  });

  it("clips at the grid's row and column bounds", () => {
    const s = fakeState();
    const writes = buildPasteWrites(s, [["x", "9"], ["y", "8"], ["z", "7"]], { col: 0, row: 3 });
    // target row 3 is the grid's last row (rowCount=4); the paste's row 1/2 ("y"/"z") fall past the edge and are clipped away.
    expect(writes).toEqual([
      { viewRowIndex: 3, columnId: "name", value: "x" },
      { viewRowIndex: 3, columnId: "qty", value: 9 },
    ]);
  });

  it("clips columns that fall past the grid's right edge", () => {
    const s = fakeState();
    const writes = buildPasteWrites(s, [["x", "9", "extra"]], { col: 0, row: 0 });
    expect(writes).toEqual([
      { viewRowIndex: 0, columnId: "name", value: "x" },
      { viewRowIndex: 0, columnId: "qty", value: 9 },
    ]);
  });

  it("skips a readOnly column", () => {
    const s = fakeState({ visibleColumns: readOnlyColumns as unknown as DataGridStoreState["visibleColumns"] });
    const writes = buildPasteWrites(s, [["x", "9"]], { col: 0, row: 0 });
    expect(writes).toEqual([{ viewRowIndex: 0, columnId: "qty", value: 9 }]);
  });

  it("skips a cell whose parsed value fails validate, without blocking the rest of the batch", () => {
    const validatingColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      {
        id: "qty",
        header: "Qty",
        accessorKey: "qty",
        type: "number",
        validate: (value) => (typeof value === "number" && value < 0 ? "must be >= 0" : null),
      },
    ];
    const s = fakeState({ visibleColumns: validatingColumns as unknown as DataGridStoreState["visibleColumns"] });
    const writes = buildPasteWrites(s, [["x", "-5"]], { col: 0, row: 0 });
    expect(writes).toEqual([{ viewRowIndex: 0, columnId: "name", value: "x" }]);
  });

  it("uses processCellFromClipboard when provided", () => {
    const s = fakeState({ processCellFromClipboard: (text) => text.toUpperCase() });
    const writes = buildPasteWrites(s, [["hi", "1"]], { col: 0, row: 0 });
    expect(writes[0]).toEqual({ viewRowIndex: 0, columnId: "name", value: "HI" });
  });

  it("a passing sync Standard Schema commits its transformed value", () => {
    const schema = { "~standard": { version: 1, vendor: "mock", validate: (v: unknown) => ({ value: Math.round(v as number) }) } };
    const schemaColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number", validate: schema as never },
    ];
    const s = fakeState({ visibleColumns: schemaColumns as unknown as DataGridStoreState["visibleColumns"] });
    const writes = buildPasteWrites(s, [["x", "9.6"]], { col: 0, row: 0 });
    expect(writes).toEqual([
      { viewRowIndex: 0, columnId: "name", value: "x" },
      { viewRowIndex: 0, columnId: "qty", value: 10 },
    ]);
  });

  it("an async Standard Schema holds the batch: a Promise of the writes, with the transformed value", async () => {
    const schema = { "~standard": { version: 1, vendor: "mock", validate: async (v: unknown) => ({ value: (v as number) * 10 }) } };
    const schemaColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number", validate: schema as never },
    ];
    const s = fakeState({ visibleColumns: schemaColumns as unknown as DataGridStoreState["visibleColumns"] });
    const resolution = buildPasteWritesRaw(s, [["x", "9"]], { col: 0, row: 0 });
    expect(resolution).toBeInstanceOf(Promise);
    // a HELD batch carries rowId so the apply can re-resolve its view position after a reorder (#90)
    await expect(resolution).resolves.toEqual({
      writes: [
        { viewRowIndex: 0, columnId: "name", value: "x", rowId: "1" },
        { viewRowIndex: 0, columnId: "qty", value: 90, rowId: "1" },
      ],
      rejected: [],
      warnings: [],
    });
  });

  it("an async rejection drops only that cell, exactly like a sync rejection", async () => {
    const schema = {
      "~standard": {
        version: 1,
        vendor: "mock",
        validate: async (v: unknown) => ((v as number) < 0 ? { issues: [{ message: "must be >= 0" }] } : { value: v }),
      },
    };
    const schemaColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number", validate: schema as never },
    ];
    const s = fakeState({ visibleColumns: schemaColumns as unknown as DataGridStoreState["visibleColumns"] });
    await expect(buildPasteWritesRaw(s, [["x", "-5"], ["y", "3"]], { col: 0, row: 0 })).resolves.toEqual({
      writes: [
        { viewRowIndex: 0, columnId: "name", value: "x", rowId: "1" },
        { viewRowIndex: 1, columnId: "name", value: "y", rowId: "2" },
        { viewRowIndex: 1, columnId: "qty", value: 3, rowId: "2" },
      ],
      rejected: [{ rowId: "1", viewRowIndex: 0, columnId: "qty", value: -5, message: "must be >= 0" }],
      warnings: [],
    });
  });
});

describe("pasteText", () => {
  function fakeActions(): DataGridActions {
    return { applyCellUpdates: vi.fn() } as unknown as DataGridActions;
  }

  it("parses TSV text and applies it via applyCellUpdates('paste'), returning true", () => {
    const s = fakeState({ selection: selectCellPure({ col: 0, row: 1 }) });
    const actions = fakeActions();
    const applied = pasteText(s, actions, "x\t9");
    expect(applied).toBe(true);
    expect(actions.applyCellUpdates).toHaveBeenCalledWith(
      [
        { viewRowIndex: 1, columnId: "name", value: "x" },
        { viewRowIndex: 1, columnId: "qty", value: 9 },
      ],
      { source: "paste", rejected: [], warnings: [] },
    );
  });

  it("returns false and applies nothing while a cell is being edited", () => {
    const s = fakeState({
      selection: selectCellPure({ col: 0, row: 0 }),
      editing: { coord: { col: 0, row: 0 }, rowId: "1", columnId: "name" },
    } as unknown as Partial<DataGridStoreState>);
    const actions = fakeActions();
    expect(pasteText(s, actions, "x")).toBe(false);
    expect(actions.applyCellUpdates).not.toHaveBeenCalled();
  });

  it("returns false when there's no paste target", () => {
    const s = fakeState({ selection: emptySelection(), activeCell: null });
    const actions = fakeActions();
    expect(pasteText(s, actions, "x")).toBe(false);
    expect(actions.applyCellUpdates).not.toHaveBeenCalled();
  });

  it("returns false for empty text (nothing to parse)", () => {
    const s = fakeState({ selection: selectCellPure({ col: 0, row: 0 }) });
    const actions = fakeActions();
    expect(pasteText(s, actions, "")).toBe(false);
    expect(actions.applyCellUpdates).not.toHaveBeenCalled();
  });

  it("returns false when processPaste vetoes the paste", () => {
    const s = fakeState({ selection: selectCellPure({ col: 0, row: 0 }), processPaste: () => false });
    const actions = fakeActions();
    expect(pasteText(s, actions, "x")).toBe(false);
    expect(actions.applyCellUpdates).not.toHaveBeenCalled();
  });

  it("returns false and applies nothing on a readOnly grid", () => {
    const s = fakeState({
      selection: selectCellPure({ col: 0, row: 0 }),
      readOnly: true,
    });
    const actions = fakeActions();
    expect(pasteText(s, actions, "x")).toBe(false);
    expect(actions.applyCellUpdates).not.toHaveBeenCalled();
  });

  const validatingColumns: readonly ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name" },
    { id: "qty", header: "Qty", accessorKey: "qty", type: "number", validate: (v: unknown) => ((v as number) < 0 ? "must be >= 0" : null) },
  ];

  it("fires onValidationError after applying the accepted cells when a sync validation rejects", () => {
    const onValidationError = vi.fn();
    const s = fakeState({
      selection: selectCellPure({ col: 0, row: 0 }),
      visibleColumns: validatingColumns as unknown as DataGridStoreState["visibleColumns"],
      onValidationError,
    });
    const actions = fakeActions();
    // mirrors the store contract: applyCellUpdates reports rejected cells through onValidationError
    // after its own write (the report is queued behind the write's emit)
    vi.mocked(actions.applyCellUpdates).mockImplementation((_writes, options) => {
      const { rejected } = options as unknown as ApplyCellUpdatesOptions;
      if (rejected && rejected.length > 0) onValidationError({ source: "paste", rejected: [...rejected] });
    });
    expect(pasteText(s, actions, "x\t-5")).toBe(true);
    expect(actions.applyCellUpdates).toHaveBeenCalledWith(
      [{ viewRowIndex: 0, columnId: "name", value: "x" }],
      { source: "paste", rejected: [{ rowId: "1", viewRowIndex: 0, columnId: "qty", value: -5, message: "must be >= 0" }], warnings: [] },
    );
    expect(onValidationError).toHaveBeenCalledWith({
      source: "paste",
      rejected: [{ rowId: "1", viewRowIndex: 0, columnId: "qty", value: -5, message: "must be >= 0" }],
    });
  });

  it("drops a held paste and its rejections when the grid turns read-only before it settles", async () => {
    const onValidationError = vi.fn();
    const asyncColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      {
        id: "qty",
        header: "Qty",
        accessorKey: "qty",
        type: "number",
        validate: { "~standard": { version: 1, vendor: "mock", validate: async () => ({ issues: [{ message: "bad" }] }) } } as never,
      },
    ];
    const s = fakeState({
      selection: selectCellPure({ col: 0, row: 0 }),
      visibleColumns: asyncColumns as unknown as DataGridStoreState["visibleColumns"],
      onValidationError,
    });
    const actions = fakeActions();
    const readOnlyLater = { getState: () => ({ ...s, readOnly: true }) as DataGridStoreState };

    expect(pasteText(s, actions, "x	-5", undefined, readOnlyLater)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(actions.applyCellUpdates).not.toHaveBeenCalled();
    expect(onValidationError).not.toHaveBeenCalled();
  });

  it("fires onValidationError once a held paste settles, after applying the accepted cells", async () => {
    const onValidationError = vi.fn();
    const asyncColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      {
        id: "qty",
        header: "Qty",
        accessorKey: "qty",
        type: "number",
        validate: { "~standard": { version: 1, vendor: "mock", validate: async () => ({ issues: [{ message: "bad" }] }) } } as never,
      },
    ];
    const s = fakeState({
      selection: selectCellPure({ col: 0, row: 0 }),
      visibleColumns: asyncColumns as unknown as DataGridStoreState["visibleColumns"],
      onValidationError,
    });
    const actions = fakeActions();
    // mirrors the store contract: the rejection report lands with the write (after it emits)
    vi.mocked(actions.applyCellUpdates).mockImplementation((_writes, options) => {
      expect(onValidationError).not.toHaveBeenCalled();
      const { rejected } = options as unknown as ApplyCellUpdatesOptions;
      if (rejected && rejected.length > 0) onValidationError({ source: "paste", rejected: [...rejected] });
    });

    expect(pasteText(s, actions, "x\t-5", undefined, { getState: () => s })).toBe(true);
    expect(onValidationError).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(actions.applyCellUpdates).toHaveBeenCalledWith(
      [{ viewRowIndex: 0, columnId: "name", value: "x", rowId: "1" }],
      { source: "paste", rejected: [{ rowId: "1", viewRowIndex: 0, columnId: "qty", value: -5, message: "bad" }], warnings: [] },
    );
    expect(onValidationError).toHaveBeenCalledWith({
      source: "paste",
      rejected: [{ rowId: "1", viewRowIndex: 0, columnId: "qty", value: -5, message: "bad" }],
    });
  });

  it.each([
    ["throws", () => { throw new Error("schema failed"); }],
    ["rejects", () => Promise.reject(new Error("schema failed"))],
  ])("refuses a pasted cell whose schema %s", async (_name, validate) => {
    const failingColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number", validate: { "~standard": { version: 1, vendor: "mock", validate } } as never },
    ];
    const s = fakeState({ selection: selectCellPure({ col: 0, row: 0 }), visibleColumns: failingColumns as unknown as DataGridStoreState["visibleColumns"] });
    const actions = fakeActions();
    expect(pasteText(s, actions, "x\t-5", undefined, { getState: () => s })).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(actions.applyCellUpdates).toHaveBeenCalledWith(
      [expect.objectContaining({ columnId: "name", value: "x" })],
      { source: "paste", rejected: [{ rowId: "1", viewRowIndex: 0, columnId: "qty", value: -5, message: "schema failed" }], warnings: [] },
    );
  });

  it("does not fire onValidationError when every pasted cell passes", () => {
    const onValidationError = vi.fn();
    const s = fakeState({
      selection: selectCellPure({ col: 0, row: 0 }),
      visibleColumns: validatingColumns as unknown as DataGridStoreState["visibleColumns"],
      onValidationError,
    });
    const actions = fakeActions();
    expect(pasteText(s, actions, "x\t5")).toBe(true);
    expect(onValidationError).not.toHaveBeenCalled();
  });
});

describe("a paste of the cell's own copy text", () => {
  type Cell = { id: string; at: unknown; qty: number; link: string };
  const pasteOnto = (at: unknown, qty: number, cells: string[][], col = 0, link = "") => {
    const data: Cell[] = [{ id: "1", at, qty, link }];
    const cols = [
      { id: "at", header: "At", accessorKey: "at", type: "dateTime" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "number", options: { decimals: 0 } },
      { id: "link", header: "Link", accessorKey: "link", type: "url" },
    ] as unknown as DataGridStoreState["visibleColumns"];
    return buildPasteWrites(fakeState({ data, columns: cols, visibleColumns: cols, cellTypes: { ...cellTypes, dateTime: dateTimeCellType } as unknown as DataGridStoreState["cellTypes"] }), cells, { col, row: 0 });
  };

  it("keeps a dateTime with digits past the millisecond", () => {
    expect(pasteOnto("2026-01-01T10:00:00.123456Z", 1, [["2026-01-01T10:00:00.123456Z"]])).toEqual([]);
  });

  it("writes the same text onto a dateTime cell that copies other text", () => {
    expect(pasteOnto("2026-01-01T10:00:00.124Z", 1, [["2026-01-01T10:00:00.123456Z"]])).toEqual([{ viewRowIndex: 0, columnId: "at", value: "2026-01-01T10:00:00.123Z" }]);
  });

  it("writes a number whose text reads back, also over a stored value that rounds to it", () => {
    expect(pasteOnto(null, 5.4, [["5"]], 1)).toEqual([{ viewRowIndex: 0, columnId: "qty", value: 5 }]);
  });

  const lookupState = (options: object, picks: unknown[]) => {
    const cols = [{ id: "pick", header: "Pick", accessorKey: "pick", type: "lookup", options }] as unknown as DataGridStoreState["visibleColumns"];
    return fakeState({ data: picks.map((pick, i) => ({ id: String(i), pick })), columns: cols, visibleColumns: cols, cellTypes: { ...cellTypes, lookup: lookupCellType } as unknown as DataGridStoreState["cellTypes"] });
  };

  it("resolves a pasted lookup key or label onto the cell that copies that text", () => {
    const options: LookupOptions = { fetchOptions: () => Promise.resolve([]) };
    lookupCellType.toText({ value: "7", label: "Acme" }, options);
    const acme = { value: "7", label: "Acme" };
    expect(buildPasteWrites(lookupState(options, ["7", "acme"]), [["7"], ["acme"]], { col: 0, row: 0 })).toEqual([
      { viewRowIndex: 0, columnId: "pick", value: acme },
      { viewRowIndex: 1, columnId: "pick", value: acme },
    ]);
  });

  it("clears a lookup cell with unresolvedPaste clear on a paste of its own unknown label, as in 2.1", () => {
    expect(buildPasteWrites(lookupState({ unresolvedPaste: "clear" }, [{ value: "7", label: "Acme" }]), [["Acme"]], { col: 0, row: 0 })).toEqual([{ viewRowIndex: 0, columnId: "pick", value: null }]);
  });

  it("still normalizes on a type that does not opt in, so a url loses its outer spaces", () => {
    expect(pasteOnto(null, 1, [[" https://a.example "]], 2, " https://a.example ")).toEqual([{ viewRowIndex: 0, columnId: "link", value: "https://a.example" }]);
  });
});

describe("a throwing accessorFn of an inline column", () => {
  it("reports once per grid and column, across copies and the search text", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const dataWrite = {};
    const inline = () => [{ id: "name", header: "Name", accessorFn: () => { throw new Error("read"); } }] as unknown as DataGridStoreState["columns"];
    const rows = [{ id: "a", name: "x" }];
    textAccessorFor(inline(), rows, undefined, dataWrite).getSearchText!(0, "name");
    for (let i = 0; i < 2; i++) {
      const cols = inline();
      serializeRect(fakeState({ data: rows, viewIndex: [0], columns: cols, visibleColumns: cols, dataWrite } as unknown as Partial<DataGridStoreState>), { x: 0, y: 0, width: 1, height: 1 });
    }
    await new Promise((resolve) => setTimeout(resolve));
    expect(reportError).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
