import { describe, expect, it, vi } from "vitest";
import type { CellType, ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DEFAULT_LABELS, unique } from "@/registry/default/blocks/data-grid/data-grid";
import * as sdk from "@/registry/default/blocks/data-grid/data-grid-sdk";
import {
  buildImportedRows as buildImportedRowsRaw,
  IMPORT_CANCELLED_MESSAGE,
  IMPORT_CHUNK_THRESHOLD_ROWS,
  type BuildImportedRowsOptions,
} from "./build-imported-rows";

async function buildImportedRows<TData>(options: BuildImportedRowsOptions<TData>): Promise<TData[]> {
  return (await buildImportedRowsRaw(options)).rows;
}

type Row = { id: string; name: string; age: number | null };

const textCellType: CellType<Row, string> = {
  Cell: () => null,
  Editor: () => null,
  toText: (value) => value ?? "",
  fromText: (text) => text,
  clearValue: () => "",
  isEmpty: (value) => value === "",
};

const numberCellType: CellType<Row, number | null> = {
  Cell: () => null,
  Editor: () => null,
  toText: (value) => (value === null ? "" : String(value)),
  fromText: (text) => {
    const n = Number(text);
    return Number.isFinite(n) && text.trim() !== "" ? n : null;
  },
  clearValue: () => null,
  isEmpty: (value) => value === null,
};

function makeColumns(): ColumnDef<Row, unknown>[] {
  return [
    { id: "name", header: "Name", accessorKey: "name", type: "text" },
    {
      id: "age",
      header: "Age",
      accessorKey: "age",
      type: "number",
      validate: (value) => (typeof value === "number" && value < 0 ? "must be non-negative" : null),
    },
  ];
}

function makeRow(index: number): Row {
  return { id: `row-${index}`, name: "", age: null };
}

describe("buildImportedRows and a clearValue that is not a plain value", () => {
  const build = (clearValue: () => unknown, dataRows: string[][]) =>
    buildImportedRows({
      dataRows,
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }, { importColumnIndex: 1, gridColumnId: "age" }],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: { ...numberCellType, clearValue } } as never,
      createRow: makeRow,
    });

  it("reads clearValue only for a cell that needs it, so an import with no invalid cell ignores an async one, as in 2.1", async () => {
    const clearValue = vi.fn(async () => null);
    await expect(build(clearValue, [["Alice", "30"]])).resolves.toEqual([{ id: "row-0", name: "Alice", age: 30 }]);
    expect(clearValue).not.toHaveBeenCalled();
  });

  it("rejects with the refusal for an invalid cell whose clearValue returns a promise", async () => {
    await expect(build(async () => null, [["Alice", "-1"]])).rejects.toThrow('[data-grid-io] clearValue of cell type "number" returned a promise, so the import stops.');
  });

  it("writes a foreign thenable as the cleared value without calling its then", async () => {
    // oxlint-disable-next-line unicorn/no-thenable -- a lazy thenable, like a query builder fragment
    const lazy = { then: vi.fn() };
    const rows = await build(() => lazy, [["Alice", "-1"]]);
    expect(rows[0]!.age).toBe(lazy);
    expect(lazy.then).not.toHaveBeenCalled();
  });
});

describe("buildImportedRows with a throwing processCellFromText", () => {
  const nullProto = Object.assign(Object.create(null), { a: 1 });
  const hooks: [string, (text: string, ctx: { fromText: (raw: string) => unknown }) => unknown][] = [
    ["ctx.fromText on rejected text", (text, ctx) => ctx.fromText(text === "bad" ? "abc" : text)],
    ["a string", (text, ctx) => { if (text === "bad") throw "boom"; return ctx.fromText(text); }],
    ["an Error", (text, ctx) => { if (text === "bad") throw new Error("boom"); return ctx.fromText(text); }],
    ["a null-prototype object", (text, ctx) => { if (text === "bad") throw nullProto; return ctx.fromText(text); }],
    ["a Symbol", (text, ctx) => { if (text === "bad") throw Symbol("boom"); return ctx.fromText(text); }],
    ["a rejected promise", (text, ctx) => (text === "bad" ? Promise.reject(new Error("boom")) : ctx.fromText(text))],
  ];
  const strictNumber: CellType<Row, number | null> = {
    ...numberCellType,
    fromText: (text) => {
      if (!/^[0-9]+$/.test(text)) throw new Error("not a number");
      return Number(text);
    },
  };
  it.each(hooks)("rejects only the bad cell when the hook throws %s", async (_label, hook) => {
    const result = await buildImportedRowsRaw({
      dataRows: [["Alice", "30"], ["Bob", "bad"], ["Cy", "50"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }, { importColumnIndex: 1, gridColumnId: "age" }],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: strictNumber } as never,
      createRow: makeRow,
      processCellFromText: hook,
    });
    expect(result.rows.map((row) => row.age)).toEqual([30, null, 50]);
    expect(result.rejected.map((cell) => [cell.rowIndex, cell.gridColumnId])).toEqual([[1, "age"]]);
  });

  it("reports no processCellFromText rejection that settles after the import was cancelled", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const controller = new AbortController();
    const hook = (_text: string, ctx: { signal: AbortSignal }) => new Promise((_, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const built = buildImportedRowsRaw({
      dataRows: [["Alice", "1"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }, { importColumnIndex: 1, gridColumnId: "age" }],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: strictNumber } as never,
      createRow: makeRow,
      processCellFromText: hook,
      signal: controller.signal,
    });
    controller.abort();
    await built.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve));
    expect(reportError).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("hands the first throw of the hook to reportError, not one per cell", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("boom");
    const hook = (text: string, ctx: { fromText: (raw: string) => unknown }) => { if (text === "bad") throw boom; return ctx.fromText(text); };
    const build = () => buildImportedRowsRaw({
      dataRows: [["Alice", "bad"], ["Bob", "bad"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }, { importColumnIndex: 1, gridColumnId: "age" }],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: strictNumber } as never,
      createRow: makeRow,
      processCellFromText: hook,
    });
    await build();
    await build();
    expect(reportError.mock.calls).toEqual([[boom]]);
    vi.unstubAllGlobals();
  });
});

describe("buildImportedRows under validationMode warn", () => {
  it("lists text the cell type cannot parse as rejected and flags nothing", async () => {
    const strictNumber: CellType<Row, number | null> = { ...numberCellType, fromText: (text) => (/^[0-9]+$/.test(text) ? Number(text) : sdk.rejectText()) };
    const columns = makeColumns().map((column) => (column.id === "age" ? { ...column, validationMode: "warn" as const } : column));
    const result = await buildImportedRowsRaw({
      dataRows: [["Alice", "abc"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }, { importColumnIndex: 1, gridColumnId: "age" }],
      columns,
      cellTypes: { text: textCellType, number: strictNumber } as never,
      createRow: makeRow,
    });
    expect(result.flagged).toEqual([]);
    expect(result.rejected.map((cell) => cell.gridColumnId)).toEqual(["age"]);
  });
});

describe("buildImportedRows", () => {
  it("lists a cell whose fromText throws in `rejected` and still builds the row", async () => {
    const throwing: CellType<Row, number | null> = { ...numberCellType, fromText: () => { throw new Error("boom"); } };
    const result = await buildImportedRowsRaw({
      dataRows: [["Alice", "30"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }, { importColumnIndex: 1, gridColumnId: "age" }],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: throwing } as never,
      createRow: makeRow,
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rejected).toEqual([{ rowIndex: 0, importColumnIndex: 1, gridColumnId: "age", message: expect.any(String) }]);
  });

  it("creates one row per data row via createRow and applies mapped cells through fromText", async () => {
    const rows = await buildImportedRows({
      dataRows: [
        ["Alice", "30"],
        ["Bob", "40"],
      ],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "age" },
      ],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });

    expect(rows).toEqual([
      { id: "row-0", name: "Alice", age: 30 },
      { id: "row-1", name: "Bob", age: 40 },
    ]);
  });

  it("skips import columns mapped to null", async () => {
    const rows = await buildImportedRows({
      dataRows: [["Alice", "30"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: null },
      ],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });

    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
  });

  it("clears a value that fails column.validate rather than dropping the row", async () => {
    const rows = await buildImportedRows({
      dataRows: [["Alice", "-5"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "age" },
      ],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });

    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
  });

  it("clears a value that fails the cell type's validate when the column declares none", async () => {
    const cappedCellType: CellType<Row, number | null> = { ...numberCellType, validate: (value) => (value !== null && value > 100 ? "too old" : null) };
    const result = await buildImportedRowsRaw<Row>({
      dataRows: [["Alice", "130"], ["Bob", "40"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "age" },
      ],
      columns: [
        { id: "name", header: "Name", accessorKey: "name", type: "text" },
        { id: "age", header: "Age", accessorKey: "age", type: "capped" },
      ],
      cellTypes: { text: textCellType, capped: cappedCellType } as never,
      createRow: makeRow,
    });

    expect(result.rows).toEqual([
      { id: "row-0", name: "Alice", age: null },
      { id: "row-1", name: "Bob", age: 40 },
    ]);
    expect(result.rejected).toEqual([{ rowIndex: 0, importColumnIndex: 1, gridColumnId: "age", message: expect.any(String) }]);
  });

  it("lists every rejected cell in `rejected` with its row and source column, and still builds all rows", async () => {
    const columns: ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", type: "text", validate: (value) => (value === "bad" ? "invalid name" : null) },
      { id: "age", header: "Age", accessorKey: "age", type: "number", validate: (value) => (typeof value === "number" && value < 0 ? "must be non-negative" : null) },
    ];
    const result = await buildImportedRowsRaw<Row>({
      dataRows: [
        ["Alice", "-5"],
        ["bad", "7"],
        ["Carol", "-1"],
      ],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "age" },
      ],
      columns,
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });

    expect(result.rows).toEqual([
      { id: "row-0", name: "Alice", age: null },
      { id: "row-1", name: "", age: 7 },
      { id: "row-2", name: "Carol", age: null },
    ]);
    expect(result.rejected).toEqual([
      { rowIndex: 0, importColumnIndex: 1, gridColumnId: "age", message: "must be non-negative" },
      { rowIndex: 1, importColumnIndex: 0, gridColumnId: "name", message: "invalid name" },
      { rowIndex: 2, importColumnIndex: 1, gridColumnId: "age", message: "must be non-negative" },
    ]);
  });

  it("passes through createRow's index for identity/defaults", async () => {
    const rows = await buildImportedRows({
      dataRows: [["A"], ["B"], ["C"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });
    expect(rows.map((r) => r.id)).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("skips a mapping whose gridColumnId doesn't match any column", async () => {
    const rows = await buildImportedRows({
      dataRows: [["Alice", "30"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "not-a-real-column" },
      ],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });
    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
  });

  it("a duplicate mapping (two source columns on one grid column) lets the first one win, once per column", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rows = await buildImportedRows({
      dataRows: [["Alice", "Bob"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "name" },
      ],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });
    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("is mapped by more than one import column"));
    warn.mockRestore();
  });

  it("applies the first-mapping-wins rule without the dev warning when NODE_ENV is production", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    try {
      const rows = await buildImportedRows({
        dataRows: [["Alice", "Bob"]],
        mapping: [
          { importColumnIndex: 0, gridColumnId: "name" },
          { importColumnIndex: 1, gridColumnId: "name" },
        ],
        columns: makeColumns(),
        cellTypes: { text: textCellType, number: numberCellType } as never,
        createRow: makeRow,
      });
      expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      warn.mockRestore();
    }
  });

  it("skips a cell whose verdict is missing from the batch result", async () => {
    const spy = vi.spyOn(sdk, "runValidateBatch").mockImplementation(
      (items: readonly sdk.ValidateBatchItem[]) => items.slice(0, -1).map((item) => ({ value: item.value })),
    );
    try {
      const rows = await buildImportedRows({
        dataRows: [
          ["Alice", "30"],
          ["Bob", "40"],
        ],
        mapping: [
          { importColumnIndex: 0, gridColumnId: "name" },
          { importColumnIndex: 1, gridColumnId: "age" },
        ],
        columns: makeColumns(),
        cellTypes: { text: textCellType, number: numberCellType } as never,
        createRow: makeRow,
      });
      // the last cell (row-1's age) has no verdict, so it keeps createRow's default
      expect(rows).toEqual([
        { id: "row-0", name: "Alice", age: 30 },
        { id: "row-1", name: "Bob", age: null },
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("defaults a column with no `type` to the 'text' cell type", async () => {
    const rows = await buildImportedRows({
      dataRows: [["Alice"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "untyped" }],
      columns: [{ id: "untyped", header: "Untyped", accessorKey: "name" }] as never,
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });
    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
  });

  it("skips a mapping whose column type has no registered cell type", async () => {
    const rows = await buildImportedRows({
      dataRows: [["Alice"]],
      mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
      columns: makeColumns(),
      cellTypes: { number: numberCellType } as never, // no "text" entry
      createRow: makeRow,
    });
    expect(rows).toEqual([{ id: "row-0", name: "", age: null }]);
  });

  it("treats a missing source cell as empty text", async () => {
    const rows = await buildImportedRows({
      dataRows: [["Alice"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "name" },
        { importColumnIndex: 1, gridColumnId: "age" },
      ],
      columns: makeColumns(),
      cellTypes: { text: textCellType, number: numberCellType } as never,
      createRow: makeRow,
    });
    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
  });
});

/** An async Standard Schema over the age column: negatives reject, everything else doubles. */
const asyncAgeSchema = {
  "~standard": {
    version: 1,
    vendor: "mock",
    validate: async (value: unknown) =>
      typeof value === "number" && value < 0
        ? { issues: [{ message: "must be non-negative" }] }
        : { value: typeof value === "number" ? value * 2 : value },
  },
};

function asyncColumns(): ColumnDef<Row, unknown>[] {
  return [
    { id: "name", header: "Name", accessorKey: "name", type: "text" },
    { id: "age", header: "Age", accessorKey: "age", type: "number", validate: asyncAgeSchema as never },
  ];
}

describe("buildImportedRows with an async schema", () => {
  const options = (dataRows: string[][]) => ({
    dataRows,
    mapping: [
      { importColumnIndex: 0, gridColumnId: "name" },
      { importColumnIndex: 1, gridColumnId: "age" },
    ],
    columns: asyncColumns(),
    cellTypes: { text: textCellType, number: numberCellType } as never,
    createRow: makeRow,
  });

  it("returns a Promise and commits the schema's transformed value", async () => {
    const result = buildImportedRowsRaw<Row>(options([["Alice", "30"]]));
    expect(result).toBeInstanceOf(Promise);
    const built = await result;
    expect(built.rows).toEqual([{ id: "row-0", name: "Alice", age: 60 }]);
    expect(built.rejected).toEqual([]);
  });

  it("clears a rejected value and keeps the rest of the row, same as the sync path", async () => {
    const { rows, rejected } = await buildImportedRowsRaw<Row>(options([["Alice", "-5"], ["Bob", "4"]]));
    expect(rows).toEqual([
      { id: "row-0", name: "Alice", age: null },
      { id: "row-1", name: "Bob", age: 8 },
    ]);
    expect(rejected).toEqual([{ rowIndex: 0, importColumnIndex: 1, gridColumnId: "age", message: expect.any(String) }]);
  });

  it.each([
    ["throws", () => { throw new Error("schema failed"); }],
    ["rejects", () => Promise.reject(new Error("schema failed"))],
  ])("clears the value of a schema that %s and reports it", async (_name, validate) => {
    const columns = asyncColumns().map((column) => (column.id === "age" ? { ...column, validate: { "~standard": { version: 1, vendor: "mock", validate } } as never } : column));
    const { rows, rejected } = await buildImportedRowsRaw<Row>({ ...options([["Alice", "30"]]), columns });
    expect(rows).toEqual([{ id: "row-0", name: "Alice", age: null }]);
    expect(rejected).toEqual([{ rowIndex: 0, importColumnIndex: 1, gridColumnId: "age", message: "schema failed" }]);
  });

  it("joins the issues of a column schema with labels.grid.validationIssues", async () => {
    const schema = { "~standard": { version: 1, vendor: "mock", validate: () => ({ issues: [{ message: "zu klein" }, { message: "keine Zahl" }] }) } };
    const columns = asyncColumns().map((column) => (column.id === "age" ? { ...column, validate: schema as never } : column));
    const labels = DEFAULT_LABELS;
    const german = { ...labels, grid: { ...labels.grid, validationIssues: (issues: readonly { message: string }[]) => issues.map((issue) => issue.message).join(" / ") } };
    const { rejected } = await buildImportedRowsRaw<Row>({ ...options([["Alice", "30"]]), columns, labels: german });
    expect(rejected.map((cell) => cell.message)).toEqual(["zu klein / keine Zahl"]);
  });
});

/** Regression for B5(a): writeCells merges same-row accessorKey writes into one spread instead of one per cell. */
type WideRow = { id: string; a: string; b: string; c: string; d: string; e: string };

function wideColumns(): ColumnDef<WideRow, unknown>[] {
  return ["a", "b", "c", "d", "e"].map((key) => ({ id: key, header: key, accessorKey: key, type: "text" }) as ColumnDef<WideRow, unknown>);
}

function makeWideRow(index: number): WideRow {
  return { id: `row-${index}`, a: "", b: "", c: "", d: "", e: "" };
}

describe("buildImportedRows — writeCells row-merged spread (B5a)", () => {
  it("produces byte-identical output to per-cell writes on a several-column fixture", async () => {
    const dataRows = [
      ["a0", "b0", "c0", "d0", "e0"],
      ["a1", "b1", "c1", "d1", "e1"],
      ["a2", "b2", "c2", "d2", "e2"],
    ];
    const mapping = ["a", "b", "c", "d", "e"].map((gridColumnId, importColumnIndex) => ({ importColumnIndex, gridColumnId }));

    const rows = await buildImportedRows<WideRow>({
      dataRows,
      mapping,
      columns: wideColumns(),
      cellTypes: { text: textCellType } as never,
      createRow: makeWideRow,
    });

    expect(rows).toEqual([
      { id: "row-0", a: "a0", b: "b0", c: "c0", d: "d0", e: "e0" },
      { id: "row-1", a: "a1", b: "b1", c: "c1", d: "d1", e: "e1" },
      { id: "row-2", a: "a2", b: "b2", c: "c2", d: "d2", e: "e2" },
    ]);
  });

  it("a setValue column still sees every earlier accessorKey cell's write in the same row (ordering preserved)", async () => {
    type Row2 = { id: string; first: string; last: string; full: string };
    const columns: ColumnDef<Row2, unknown>[] = [
      { id: "first", header: "First", accessorKey: "first", type: "text" },
      { id: "last", header: "Last", accessorKey: "last", type: "text" },
      {
        id: "full",
        header: "Full",
        // setValue reads the row's `first`/`last` as already written by the earlier accessorKey cells.
        setValue: (row: Row2) => ({ ...row, full: `${row.first} ${row.last}`.trim() }),
        type: "text",
      },
    ];

    const rows = await buildImportedRows<Row2>({
      dataRows: [["Alice", "Doe", "ignored"]],
      mapping: [
        { importColumnIndex: 0, gridColumnId: "first" },
        { importColumnIndex: 1, gridColumnId: "last" },
        { importColumnIndex: 2, gridColumnId: "full" },
      ],
      columns,
      cellTypes: { text: textCellType } as never,
      createRow: (index) => ({ id: `row-${index}`, first: "", last: "", full: "" }),
    });

    expect(rows).toEqual([{ id: "row-0", first: "Alice", last: "Doe", full: "Alice Doe" }]);
  });
});

/** Regression for B5(b): large imports chunk (yield + cancellable) instead of hard-blocking with no affordance. */
describe("buildImportedRows — chunked path for large imports (B5b)", () => {
  function manyDataRows(count: number): string[][] {
    return Array.from({ length: count }, (_, i) => [`name-${i}`, String(i)]);
  }

  const chunkOptions = (dataRows: string[][], signal?: AbortSignal) => ({
    dataRows,
    mapping: [
      { importColumnIndex: 0, gridColumnId: "name" },
      { importColumnIndex: 1, gridColumnId: "age" },
    ],
    columns: makeColumns(),
    cellTypes: { text: textCellType, number: numberCellType } as never,
    createRow: makeRow,
    signal,
  });

  it("a small synchronous build returns a thenable", async () => {
    const result = buildImportedRowsRaw<Row>(chunkOptions(manyDataRows(IMPORT_CHUNK_THRESHOLD_ROWS)));
    expect(result).toBeInstanceOf(Promise);
    expect((await result).rows).toHaveLength(IMPORT_CHUNK_THRESHOLD_ROWS);
  });

  it("rejects instead of throwing when an option is invalid", async () => {
    await expect(buildImportedRowsRaw<Row>(undefined as never)).rejects.toThrow();
  });

  it("returns a Promise above the chunk threshold, resolving to the same rows the sync path would build", async () => {
    const dataRows = manyDataRows(IMPORT_CHUNK_THRESHOLD_ROWS + 1);
    const result = buildImportedRowsRaw<Row>(chunkOptions(dataRows));
    expect(result).toBeInstanceOf(Promise);
    const { rows } = await result;
    expect(rows).toHaveLength(dataRows.length);
    expect(rows[0]).toEqual({ id: "row-0", name: "name-0", age: 0 });
    expect(rows[rows.length - 1]).toEqual({ id: `row-${dataRows.length - 1}`, name: `name-${dataRows.length - 1}`, age: dataRows.length - 1 });
  });

  it("rejects once `signal` is aborted between chunks, instead of finishing the import", async () => {
    const controller = new AbortController();
    const dataRows = manyDataRows(IMPORT_CHUNK_THRESHOLD_ROWS * 3);
    const result = buildImportedRowsRaw<Row>(chunkOptions(dataRows, controller.signal));
    expect(result).toBeInstanceOf(Promise);
    // aborting synchronously would race the first chunk's own synchronous prefix (it hasn't reached
    // its first `await` yet, so it can't have observed the signal); wait one macrotask so at least the
    // first chunk's yield has happened, then abort mid-flight — proving cancellation actually lands
    // before the whole (3-chunk) import finishes, not just as a same-tick no-op.
    await new Promise((resolve) => setTimeout(resolve));
    controller.abort();
    await expect(result).rejects.toThrow(IMPORT_CANCELLED_MESSAGE);
  });

  it("rejects on the post-loop check when the signal aborts after the final chunk's work", async () => {
    const controller = new AbortController();
    const dataRows = manyDataRows(IMPORT_CHUNK_THRESHOLD_ROWS + 1); // 3 chunks
    // the final row's fromText runs during the last chunk — after its top-of-loop abort check — so an
    // abort scheduled here can only be observed by the post-loop check, not by the per-chunk one
    const abortingTextType = {
      ...textCellType,
      fromText: (text: string) => {
        if (text === `name-${dataRows.length - 1}`) setTimeout(() => controller.abort(), 0);
        return text;
      },
    };
    // the timer fallback of the chunk yield runs the abort timer first, as it was queued first
    vi.stubGlobal("MessageChannel", undefined);
    try {
      const result = buildImportedRowsRaw<Row>({
        ...chunkOptions(dataRows, controller.signal),
        cellTypes: { text: abortingTextType, number: numberCellType } as never,
      });
      expect(result).toBeInstanceOf(Promise);
      await expect(result).rejects.toThrow(IMPORT_CANCELLED_MESSAGE);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("buildImportedRows unique() against existing rows", () => {
  const uniqueColumns = (): ColumnDef<Row, unknown>[] => [{ id: "name", header: "Name", accessorKey: "name", type: "text", validate: unique(), validationMode: "warn" }];
  const options = (existingRows?: Row[]): BuildImportedRowsOptions<Row> => ({
    dataRows: [["Ada"], ["Bob"]],
    mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
    columns: uniqueColumns(),
    cellTypes: { text: textCellType, number: numberCellType } as never,
    createRow: (index) => ({ id: `new-${index}`, name: "", age: null }),
    existingRows,
  });

  it("flags an imported value that an existing row holds", async () => {
    const result = await buildImportedRowsRaw(options([{ id: "a", name: "Ada", age: 1 }]));
    expect(result.flagged.map((cell) => cell.rowIndex)).toEqual([0]);
  });

  it("compares the imported rows with each other only, without existing rows", async () => {
    const result = await buildImportedRowsRaw(options());
    expect(result.flagged).toEqual([]);
  });

  it("flags a duplicate that sits in another chunk of a chunked import", async () => {
    const dataRows = Array.from({ length: IMPORT_CHUNK_THRESHOLD_ROWS + 1 }, (_, i) => [i === 0 || i === IMPORT_CHUNK_THRESHOLD_ROWS ? "Ada" : `name-${i}`]);
    const result = await buildImportedRowsRaw({ ...options(), dataRows });
    expect(result.flagged.map((cell) => cell.rowIndex)).toEqual([0, IMPORT_CHUNK_THRESHOLD_ROWS]);
  });

  describe("a createRow that throws on a later row", () => {
    for (const path of ["small", "chunked"] as const) {
      it(`on the ${path} path drops the rejection of an earlier row and rejects with the throw`, async () => {
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        const earlier = Promise.reject(new Error("earlier"));
        const build = buildImportedRowsRaw<Row>({
          dataRows: [["Alice"], ["Bob"]],
          mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
          columns: makeColumns(),
          cellTypes: { text: textCellType, number: numberCellType } as never,
          createRow: (index) => {
            if (index === 0) return earlier;
            throw new Error("later");
          },
          ...(path === "chunked" ? { processCellFromText: (text: string) => text } : {}),
        });
        await expect(build).rejects.toThrow("later");
        await new Promise((resolve) => setTimeout(resolve));
        process.off("unhandledRejection", unhandled);
        expect(unhandled).not.toHaveBeenCalled();
      });
    }
  });

  describe("validateRow", () => {
    const run = (validateRow: BuildImportedRowsOptions<Row>["validateRow"], extra: Partial<BuildImportedRowsOptions<Row>> = {}) =>
      buildImportedRowsRaw({
        dataRows: [["Alice", "30"], ["Bob", "40"]],
        mapping: [
          { importColumnIndex: 0, gridColumnId: "name" },
          { importColumnIndex: 1, gridColumnId: "age" },
        ],
        columns: makeColumns(),
        cellTypes: { text: textCellType, number: numberCellType } as never,
        createRow: makeRow,
        validateRow,
        ...extra,
      });

    it("clears a refused mapped cell and lists it in rejected", async () => {
      const result = await run((row) => (row.name === "Bob" ? { name: "taken" } : null));
      expect(result.rows.map((row) => row.name)).toEqual(["Alice", ""]);
      expect(result.rejected).toEqual([{ rowIndex: 1, importColumnIndex: 0, gridColumnId: "name", message: "taken" }]);
    });

    it("passes the row id from getRowId and awaits an async verdict", async () => {
      const ids: string[] = [];
      const result = await run(
        async (_row, id) => {
          ids.push(id);
          return { age: "no" };
        },
        { getRowId: (_row, index) => `r${index + 10}` },
      );
      expect(ids).toEqual(["r10", "r11"]);
      expect(result.rejected).toHaveLength(2);
    });

    it("flags a verdict for an unmapped column and ignores a throw and unknown keys", async () => {
      const result = await buildImportedRowsRaw({
        dataRows: [["Alice"], ["Bob"]],
        mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
        columns: makeColumns(),
        cellTypes: { text: textCellType, number: numberCellType } as never,
        createRow: makeRow,
        validateRow: (row) => {
          if (row.name === "Bob") throw new Error("boom");
          return { age: "bad", nope: "x" };
        },
      });
      expect(result.rejected).toEqual([]);
      expect(result.flagged).toEqual([{ rowIndex: 0, importColumnIndex: -1, gridColumnId: "age", message: "bad" }]);
    });

    it("hands the first throw and the first rejection of validateRow to reportError", async () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const thrown = new Error("thrown");
      const rejected = new Error("rejected");
      const throwing = () => {
        throw thrown;
      };
      const rejecting = () => Promise.reject(rejected);
      await run(throwing);
      await run(throwing);
      await run(rejecting);
      await Promise.resolve();
      expect(reportError.mock.calls).toEqual([[thrown], [rejected]]);
      vi.unstubAllGlobals();
    });

    it("reports a throw of getRowId as getRowId, and gives that row no verdict", async () => {
      vi.stubGlobal("reportError", undefined);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const validateRow = vi.fn(() => ({ name: "taken" }));
      const result = await run(validateRow, {
        getRowId: (_row, index) => {
          if (index === 1) throw new Error("no id");
          return `r${index}`;
        },
      });
      await Promise.resolve();
      expect(result.rejected.map((cell) => cell.rowIndex)).toEqual([0]);
      expect(validateRow).toHaveBeenCalledTimes(1);
      expect(consoleError.mock.calls.map(([text]) => text)).toEqual(["[data-grid-io] getRowId threw during an import, so the row gets no verdict:"]);
      consoleError.mockRestore();
      vi.unstubAllGlobals();
    });

    it("cancels between chunks", async () => {
      const controller = new AbortController();
      const dataRows = Array.from({ length: 4_100 }, () => ["x"]);
      const pending = buildImportedRowsRaw({
        dataRows,
        mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
        columns: makeColumns(),
        cellTypes: { text: textCellType, number: numberCellType } as never,
        createRow: makeRow,
        signal: controller.signal,
        validateRow: () => {
          controller.abort();
          return null;
        },
      });
      await expect(pending).rejects.toThrow(IMPORT_CANCELLED_MESSAGE);
    });
  });
});
