import { describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { cellTypes } from "../cell-types/cell-types";
import { checkDevGuardrails, computeCellPatchBatch, computeDeleteBatch, computeDuplicateBatch, computeInsertRowsBatch, computeRowEditsBatch, prevalidatePatches } from "./commit";
import type { DataGridStoreState, InternalSyncProps } from "./types";

type Row = { id: string; name: string; age: number; locked: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
  { id: "locked", header: "Locked", accessorKey: "locked", readOnly: true },
];

function rows(): Row[] {
  return [
    { id: "1", name: "Charlie", age: 30, locked: "orig" },
    { id: "2", name: "Alice", age: 25, locked: "orig" },
    { id: "3", name: "Bob", age: 40, locked: "orig" },
  ];
}

function fakeState(overrides: Partial<DataGridStoreState> = {}): DataGridStoreState {
  const data = overrides.data ?? rows();
  return {
    data,
    columns,
    visibleColumns: columns,
    viewIndex: data.map((_, i) => i),
    getRowId: (row: Row) => row.id,
    cellTypes: cellTypes as unknown as DataGridStoreState["cellTypes"],
    ...overrides,
  } as unknown as DataGridStoreState;
}

describe("computeInsertRowsBatch", () => {
  it("splices every row at dataRowIndex and emits one id-keyed insert op per row at snapshot indices", () => {
    const s = fakeState();
    const rowsToInsert = [
      { id: "n1", name: "N1", age: 0, locked: "" },
      { id: "n2", name: "N2", age: 0, locked: "" },
    ];

    const batch = computeInsertRowsBatch(s, 1, rowsToInsert);

    expect(batch.nextData.map((r) => (r as Row).id)).toEqual(["1", "n1", "n2", "2", "3"]);
    expect(batch.ops).toEqual([
      { type: "insert", rowId: "n1", row: rowsToInsert[0], index: 1 },
      { type: "insert", rowId: "n2", row: rowsToInsert[1], index: 2 },
    ]);
  });

  it("returns an empty batch (original data, no ops) for zero rows", () => {
    const s = fakeState();
    const batch = computeInsertRowsBatch(s, 1, []);
    expect(batch.nextData).toEqual(s.data);
    expect(batch.ops).toEqual([]);
  });
});

describe("computeRowEditsBatch", () => {
  it("changes no row that readOnly, accessorFn or setValue saw earlier in the batch", () => {
    const seen: { row: Row; copy: Row }[] = [];
    const see = (row: Row) => (seen.push({ row, copy: { ...row } }), row);
    const cols: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "guarded", header: "Guarded", accessorKey: "locked", readOnly: (row) => see(row).age < 0 },
      { id: "derived", header: "Derived", accessorFn: (row) => see(row).name, setValue: (row, value) => ({ ...see(row), name: String(value) }) },
      { id: "age", header: "Age", accessorKey: "age", type: "number" },
    ];
    const s = fakeState({ columns: cols, visibleColumns: cols } as unknown as Partial<DataGridStoreState>);
    const values = [["name", "A"], ["guarded", "B"], ["age", 1], ["derived", "C"], ["age", 2], ["name", "D"], ["derived", "D"], ["age", 3]] as const;
    const batch = computeRowEditsBatch(s, values.map(([columnId, value]) => ({ viewRowIndex: 0, columnId, value })));

    expect(batch?.nextData[0]).toEqual({ id: "1", name: "D", age: 3, locked: "B" });
    expect(seen.map(({ row }) => row)).toEqual(seen.map(({ copy }) => copy));
    expect(s.data).toEqual(rows());
  });

  it("preserves batch semantics while resolving columns by id", () => {
    const s = fakeState();

    const batch = computeRowEditsBatch(s, [
      { viewRowIndex: 0, columnId: "name", value: "Alpha" },
      { viewRowIndex: 0, columnId: "age", value: 30 },
      { viewRowIndex: 0, columnId: "name", value: "Beta" },
      { viewRowIndex: 0, columnId: "locked", value: "ignored" },
      { viewRowIndex: 99, columnId: "name", value: "ghost" },
      { viewRowIndex: 1, columnId: "missing", value: "nowhere" },
    ]);

    expect(batch).not.toBeNull();
    const { nextData, ops } = batch!;
    expect(ops).toEqual([
      {
        type: "update",
        rowId: "1",
        row: { id: "1", name: "Beta", age: 30, locked: "orig" },
        prev: { id: "1", name: "Charlie", age: 30, locked: "orig" },
        cells: [{ columnId: "name", value: "Beta", prev: "Charlie" }],
      },
    ]);
    expect(nextData).toEqual([
      { id: "1", name: "Beta", age: 30, locked: "orig" },
      { id: "2", name: "Alice", age: 25, locked: "orig" },
      { id: "3", name: "Bob", age: 40, locked: "orig" },
    ]);
  });

  it("returns null when every write is skipped", () => {
    const s = fakeState();
    expect(
      computeRowEditsBatch(s, [
        { viewRowIndex: 0, columnId: "locked", value: "ignored" },
        { viewRowIndex: 99, columnId: "name", value: "ghost" },
        { viewRowIndex: 1, columnId: "missing", value: "nowhere" },
      ]),
    ).toBeNull();
  });

  it("keeps a null pre-batch value as prev when a later write in the batch hits the same cell", () => {
    const s = fakeState({ data: [{ id: "1", name: null as unknown as string, age: 30, locked: "" }] });
    const batch = computeRowEditsBatch(s, [
      { viewRowIndex: 0, columnId: "name", value: "first" },
      { viewRowIndex: 0, columnId: "name", value: "second" },
    ]);
    expect(batch?.ops[0]).toMatchObject({ cells: [{ columnId: "name", value: "second", prev: null }] });
  });
});

describe("computeDuplicateBatch", () => {
  it("puts each insert op at its copy's index when an earlier source gets no copy", () => {
    const s = fakeState({ duplicateRow: () => undefined });
    const copy = { id: "3-copy", name: "Bob", age: 40, locked: "orig" };
    const batch = computeDuplicateBatch(s, [0, 2], new Map<number, unknown>([[0, undefined], [2, copy]]));
    expect(batch?.nextData.indexOf(copy)).toBe(3);
    expect(batch?.ops).toEqual([{ type: "insert", rowId: "3-copy", row: copy, index: 3 }]);
  });
});

/** The splice builders these replaced: the batches must match them slot for slot, holes included. */
function spliceDelete(data: readonly unknown[], indexes: readonly number[]): unknown[] {
  const ascending = Array.from(new Set(indexes)).sort((a, b) => a - b);
  const next = data.slice();
  for (let i = ascending.length - 1; i >= 0; i--) next.splice(ascending[i]!, 1);
  return next;
}
function spliceDuplicate(data: readonly unknown[], landing: readonly number[], copies: ReadonlyMap<number, unknown>): unknown[] {
  const next = data.slice();
  for (let i = landing.length - 1; i >= 0; i--) next.splice(landing[i]! + 1, 0, copies.get(landing[i]!));
  return next;
}

describe("row batches in one pass", () => {
  const seeded = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

  it("matches the splice result and the operations on random indexes with duplicates, holes, and out-of-range indexes", () => {
    const random = seeded(7);
    for (let round = 0; round < 50; round++) {
      const length = Math.floor(random() * 40);
      const data: (Row | undefined)[] = new Array(length);
      for (let i = 0; i < length; i++) if (random() > 0.2) data[i] = { id: `r${i}`, name: "", age: i, locked: "" };
      const indexes = Array.from({ length: Math.floor(random() * 20) }, () => Math.floor(random() * (length + 5)));
      const s = fakeState({ data: data, duplicateRow: () => undefined });
      const deleted = computeDeleteBatch(s, indexes);
      if (indexes.length > 0) expect(deleted!.nextData).toStrictEqual(spliceDelete(data, indexes));
      const copies = new Map<number, unknown>(indexes.filter(() => random() > 0.3).map((i) => [i, { id: `r${i}-copy` }]));
      const landing = Array.from(new Set(indexes)).sort((a, b) => a - b).filter((i) => data[i] !== undefined && copies.get(i) !== undefined);
      const duplicated = computeDuplicateBatch(s, indexes, copies);
      if (indexes.length > 0) {
        expect(duplicated!.nextData).toStrictEqual(spliceDuplicate(data, landing, copies));
        expect(duplicated!.ops.map((op) => (op.type === "insert" ? duplicated!.nextData[op.index] : null))).toEqual(duplicated!.ops.map((op) => (op.type === "insert" ? op.row : null)));
      }
    }
  });
});

describe("app-sized lists stay out of call arguments", () => {
  it("inserts 500k rows, past the engine's argument limit", () => {
    const added = Array.from({ length: 500_000 }, (_, i) => ({ id: `n${i}`, name: "", age: 0, locked: "" }));
    const batch = computeInsertRowsBatch(fakeState(), 1, added);
    expect(batch.nextData).toHaveLength(500_003);
    expect((batch.nextData[500_001] as Row).id).toBe("2");
  });

  it("keeps 500k warn-mode failures of one batch", () => {
    const data = Array.from({ length: 500_000 }, (_, i) => ({ id: `r${i}`, name: "", age: i, locked: "" }));
    const warned = [{ id: "name", header: "Name", accessorKey: "name", validationMode: "warn", validate: () => "bad" }] as unknown as DataGridStoreState["columns"];
    const s = fakeState({ data, columns: warned });
    const patches = data.map((row) => ({ rowId: row.id, columnId: "name", value: "x" }));
    const result = prevalidatePatches(s, patches, new Map(data.map((row, i) => [row.id, i])));
    expect("then" in result ? null : result.warnings).toHaveLength(500_000);
  });
});

describe("computeCellPatchBatch", () => {
  it("keeps an undefined pre-batch value as prev when two patches hit the same cell", () => {
    const s = fakeState({ data: [{ id: "1", name: undefined as unknown as string, age: 30, locked: "" }], saveStatus: new Map() });
    const batch = computeCellPatchBatch(s, [
      { rowId: "1", columnId: "name", value: "first" },
      { rowId: "1", columnId: "name", value: "second" },
    ], new Map([["1", 0]]), true);
    expect(batch.ops[0]).toMatchObject({ cells: [{ columnId: "name", value: "second", prev: undefined }] });
  });

  const manyColumns = (many: NonNullable<ColumnDef<Row, unknown>["validateMany"]>): readonly ColumnDef<Row, unknown>[] => [
    columns[0]!,
    { id: "age", header: "Age", accessorKey: "age", type: "number", validateMany: many },
  ];

  it("runs validateMany for a cell after an earlier patch to the same row", () => {
    const cols = manyColumns((cells) => cells.map((cell) => (cell.value === 99 ? "taken" : null)));
    const s = fakeState({ columns: cols, visibleColumns: cols, saveStatus: new Map() } as unknown as Partial<DataGridStoreState>);
    const batch = computeCellPatchBatch(s, [
      { rowId: "1", columnId: "name", value: "Dana" },
      { rowId: "1", columnId: "age", value: 99 },
    ], new Map([["1", 0]]), false, "app");
    expect(batch.rejected).toEqual([{ patchIndex: 1, message: "taken" }]);
  });

  it("gives validateMany only loaded rows, so an unknown row id cannot reject the other cells", () => {
    const cols = manyColumns((cells) => cells.map((cell) => (cell.row.id === "none" ? "no" : null)));
    const s = fakeState({ columns: cols, visibleColumns: cols, saveStatus: new Map() } as unknown as Partial<DataGridStoreState>);
    const batch = computeCellPatchBatch(s, [
      { rowId: "ghost", columnId: "age", value: 1 },
      { rowId: "1", columnId: "age", value: 2 },
    ], new Map([["1", 0]]), false, "app");
    expect(batch.rejected).toEqual([]);
    expect(batch.ops).toHaveLength(1);
  });
});

describe("checkDevGuardrails defaultData seed", () => {
  const props = (defaultData?: unknown[]) => ({ columns, getRowId: (row: Row) => row.id, defaultData }) as unknown as InternalSyncProps;
  const seedWarnings = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.filter(([m]) => String(m).includes("defaultData seeds the grid once"));

  it("warns once when defaultData changes after an empty seed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const warned = new Set<string>();
    checkDevGuardrails(props([]), undefined, undefined, warned);
    checkDevGuardrails(props(rows()), columns as never, undefined, warned);
    checkDevGuardrails(props(rows()), columns as never, undefined, warned);
    expect(seedWarnings(warn)).toHaveLength(1);
    warn.mockRestore();
  });

  it("stays silent after a non-empty seed and for controlled data", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const warned = new Set<string>();
    checkDevGuardrails(props(rows()), undefined, undefined, warned);
    checkDevGuardrails(props([...rows(), ...rows()]), columns as never, undefined, warned);
    const controlled = new Set<string>();
    checkDevGuardrails({ ...props([]), defaultData: undefined, data: [] }, undefined, undefined, controlled);
    checkDevGuardrails({ ...props([]), defaultData: undefined, data: rows() }, undefined, undefined, controlled);
    expect(seedWarnings(warn)).toHaveLength(0);
    warn.mockRestore();
  });
});
