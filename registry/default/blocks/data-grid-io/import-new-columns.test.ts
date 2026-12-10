import fc from "fast-check";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { numberCellType, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { guessImportColumnType, importColumnId, MAX_IMPORT_COLUMN_ID_LENGTH } from "./import-new-columns";
import { useDataGridImportPreview, type ImportBuildResult, type ImportTargetColumn } from "./use-data-grid-import";
import { buildImportedRows, IMPORT_CANCELLED_MESSAGE } from "./build-imported-rows";
import { translatesRejectedCells, useImportReview, type ReviewBuild } from "./import-review";
import { workbookFile } from "./xlsx-fixtures.test-helper";

describe("importColumnId", () => {
  it.each([
    ["Unit price", "unitPrice"],
    ["  notes ", "notes"],
    ["first_name", "firstName"],
    ["E-Mail Address", "eMailAddress"],
    ["Größe", "große"],
    ["URL", "url"],
    ["__proto__", "proto"],
    ["2024 Sales", "2024Sales"],
  ])("derives %j as %j", (header, id) => {
    expect(importColumnId(header, 0, new Set())).toBe(id);
  });

  it("names a header without letters or digits by its position", () => {
    expect(importColumnId("", 2, new Set())).toBe("column3");
    expect(importColumnId("—", 0, new Set())).toBe("column1");
  });

  it("adds the first free number on a collision with a taken id or an Object.prototype name", () => {
    expect(importColumnId("Notes", 0, new Set(["notes"]))).toBe("notes2");
    expect(importColumnId("Notes", 0, new Set(["notes", "notes2"]))).toBe("notes3");
    expect(importColumnId("constructor", 0, new Set())).toBe("constructor2");
    expect(importColumnId("toString", 0, new Set())).toBe("toString2");
  });

  it("gives unique, bounded, safe ids that are the same on every call", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 120 }), { maxLength: 12 }), fc.array(fc.string({ maxLength: 12 }), { maxLength: 6 }), (headers, existing) => {
        const derive = () => {
          const taken = new Set(existing);
          return headers.map((header, index) => {
            const id = importColumnId(header, index, taken);
            taken.add(id);
            return id;
          });
        };
        const ids = derive();
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) {
          expect(existing).not.toContain(id);
          expect(id in Object.prototype).toBe(false);
          expect(id.length).toBeLessThanOrEqual(MAX_IMPORT_COLUMN_ID_LENGTH + 4);
          expect(id).toMatch(/^[\p{L}\p{N}]+$/u);
        }
        expect(derive()).toEqual(ids);
      }),
    );
  });
});

describe("guessImportColumnType", () => {
  const column = (...values: string[]) => values.map((value) => [value]);
  it.each([
    [column("1", "2.5", "", "-3"), "number"],
    [column("2024-01-15", "2024-02-01"), "date"],
    [column("1", "hello"), "text"],
    [column("1", "2024-01-15"), "text"],
    [column("", ""), "text"],
    [column("01234", "02134"), "text"],
  ] as const)("reads %j as %s", (rows, type) => {
    expect(guessImportColumnType(rows, 0)).toBe(type);
  });
});

type Row = { id: string; name: string };

const textCellType: CellType<Row, string> = {
  Cell: () => null,
  Editor: () => null,
  toText: (value) => value ?? "",
  fromText: (text) => text,
  clearValue: () => "",
  isEmpty: (value) => value === "",
};
const cellTypes = { text: textCellType, number: numberCellType } as never;
const columns = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "notes", header: "Remarks", accessorKey: "notes", type: "text" },
] as unknown as ColumnDef<Row, unknown>[];
const targets: ImportTargetColumn[] = [{ id: "name", header: "Name" }, { id: "notes", header: "Remarks" }];
const csv = (text: string) => new File([text], "people.csv", { type: "text/csv" });

describe("new columns in useDataGridImportPreview", () => {
  it("lists each file column set to a new column, with an id clear of the grid's ids", async () => {
    const { result } = renderHook(() => useDataGridImportPreview());
    await act(async () => result.current.loadFile(csv("Name,Notes,Unit price\nAlice,hi,3"), targets));
    expect(result.current.newColumns).toEqual([]);
    act(() => {
      result.current.setNewColumn(1);
      result.current.setNewColumn(2);
    });
    expect(result.current.newColumns).toEqual([
      { id: "notes2", header: "Notes", type: "text", importColumnIndex: 1 },
      { id: "unitPrice", header: "Unit price", type: "number", importColumnIndex: 2 },
    ]);
    act(() => result.current.setMapping(1, null));
    expect(result.current.newColumns.map((column) => column.id)).toEqual(["unitPrice"]);
  });

  it("builds the rows with the values under the new ids and names them in the mapping", async () => {
    const { result } = renderHook(() => useDataGridImportPreview());
    await act(async () => result.current.loadFile(csv("Name,Notes,Unit price\nAlice,hi,3\nBob,,4.5"), targets));
    act(() => {
      result.current.setNewColumn(1);
      result.current.setNewColumn(2);
    });
    let mapping: unknown;
    const built = await result.current.build<Row>({
      columns,
      cellTypes,
      createRow: (index) => ({ id: String(index), name: "" }),
      processImportRows: (payload) => {
        mapping = payload.mapping;
        return payload.rows;
      },
    });
    expect(built?.rows).toEqual([
      { id: "0", name: "Alice", notes2: "hi", unitPrice: 3 },
      { id: "1", name: "Bob", notes2: "", unitPrice: 4.5 },
    ]);
    expect(mapping).toEqual([
      { importColumnIndex: 0, gridColumnId: "name" },
      { importColumnIndex: 1, gridColumnId: "notes2", newColumn: true },
      { importColumnIndex: 2, gridColumnId: "unitPrice", newColumn: true },
    ]);
  });

  it("keeps clear of the conventional row id field on an empty grid", async () => {
    const { result } = renderHook(() => useDataGridImportPreview());
    await act(async () => result.current.loadFile(csv("ID\n7"), targets));
    act(() => result.current.setNewColumn(0));
    expect(result.current.newColumns.map((column) => column.id)).toEqual(["id2"]);
  });

  it("derives the id and header again after the header row toggles", async () => {
    const { result } = renderHook(() => useDataGridImportPreview());
    await act(async () => result.current.loadFile(csv("Name,Notes\nAlice,hi"), targets));
    act(() => result.current.setNewColumn(1));
    act(() => result.current.setHasHeaderRow(false));
    expect(result.current.newColumns).toEqual([{ id: "column2", header: "Column 2", type: "text", importColumnIndex: 1 }]);
  });
});

describe("review aborts and resets", () => {
  it("an abort stops a small build from starting more async validations", async () => {
    let started = 0;
    // an async schema: the import runs it with the shared concurrency cap
    const slowSchema = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: async (value: unknown) => {
          started++;
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { value };
        },
      },
    };
    const asyncColumns = [{ id: "name", header: "Name", accessorKey: "name", type: "text", validate: slowSchema }] as unknown as ColumnDef<Row, unknown>[];
    const controller = new AbortController();
    vi.useFakeTimers();
    try {
      const run = buildImportedRows<Row>({
        dataRows: Array.from({ length: 200 }, (_, i) => [`n${i}`]),
        mapping: [{ importColumnIndex: 0, gridColumnId: "name" }],
        columns: asyncColumns,
        cellTypes,
        createRow: (index) => ({ id: String(index), name: "" }),
        signal: controller.signal,
      });
      const outcome = Promise.resolve(run).then(() => "resolved", (error: unknown) => error);
      expect(started).toBeGreaterThan(0);
      controller.abort();
      const atAbort = started;
      // far past every 5 ms validation, so a build that ignores the abort runs all 200
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(outcome).resolves.toMatchObject({ message: IMPORT_CANCELLED_MESSAGE });
      expect(started).toBe(atAbort);
      expect(started).toBeLessThan(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the last review once the rows change, before the new run answers", async () => {
    const answered = () => Promise.resolve({ rows: [], rejected: [{ rowIndex: 0, importColumnIndex: 0, gridColumnId: "name", message: "bad" }], flagged: [] });
    const pending = () => new Promise<never>(() => {});
    const reasonOf = () => "bad";
    const { result, rerender } = renderHook(({ build, options, rows }) => useImportReview(build as never, options as never, reasonOf, rows), {
      initialProps: { build: answered, options: { columns: [] }, rows: [["a"]] },
    });
    await act(async () => {});
    expect(result.current.review?.counts.get("name")).toBe(1);
    rerender({ build: pending, options: { columns: [] }, rows: [["b"]] });
    expect(result.current.review).toBeNull();
  });
});

describe("review on a mapping change", () => {
  type Answer = { resolve: (result: ImportBuildResult<never>) => void; reject: (error: Error) => void };
  const rejectedIn = (gridColumnId: string): ImportBuildResult<never> => ({ rows: [], rejected: [{ rowIndex: 0, importColumnIndex: 0, gridColumnId, message: "bad" }], flagged: [] });
  const setup = () => {
    // StrictMode runs each effect twice; the last run is the live one
    const answers: Answer[] = [];
    const build: ReviewBuild = () => new Promise((resolve, reject) => answers.push({ resolve, reject }));
    const rows = [["a"]];
    const hook = renderHook(({ options, paused }) => useImportReview(build, options, () => "bad", rows, paused), { initialProps: { options: {}, paused: false } });
    return { answers, ...hook };
  };

  it("keeps the last review, marked pending, until the run for the new mapping answers", async () => {
    const { answers, result, rerender } = setup();
    await act(async () => answers.at(-1)?.resolve(rejectedIn("name")));
    expect(result.current.pending).toBe(false);
    rerender({ options: {}, paused: false });
    expect(result.current.review?.counts.get("name")).toBe(1);
    expect(result.current.pending).toBe(true);
    await act(async () => answers.at(-1)?.resolve(rejectedIn("role")));
    expect([...(result.current.review?.counts.keys() ?? [])]).toEqual(["role"]);
    expect(result.current.pending).toBe(false);
  });

  it("drops the last review when the new run fails", async () => {
    const { answers, result, rerender } = setup();
    await act(async () => answers.at(-1)?.resolve(rejectedIn("name")));
    rerender({ options: {}, paused: false });
    await act(async () => answers.at(-1)?.reject(new Error("parse failed")));
    expect(result.current).toEqual({ review: null, pending: false });
  });

  it("starts no run while paused and keeps the last review", async () => {
    const { answers, result, rerender } = setup();
    await act(async () => answers.at(-1)?.resolve(rejectedIn("name")));
    const runs = answers.length;
    rerender({ options: {}, paused: true });
    expect(answers).toHaveLength(runs);
    expect(result.current).toEqual({ review: expect.objectContaining({ counts: new Map([["name", 1]]) }), pending: false });
  });

  it("keeps the import rows across a mapping change, so the review keeps its rows", async () => {
    const { result } = renderHook(() => useDataGridImportPreview());
    await act(async () => result.current.loadFile(csv("Name,Notes\nAlice,hi"), targets));
    const before = result.current.importRows;
    act(() => result.current.setMapping(1, null));
    expect(result.current.importRows).toBe(before);
  });
});

describe("translated importRejectedCells", () => {
  const english = (count: number, locale: string) => `${count.toLocaleString(locale)} cell failed validation and was left empty.`;
  it.each([
    ["the default in en-US", (count: number) => english(count, "en-US"), false],
    ["the default with Arabic digits", (count: number) => english(count, "ar-EG-u-nu-arab"), false],
    ["a translation", (count: number) => `${count} Zelle ist leer.`, true],
  ])("%s", (_, label, translated) => {
    expect(translatesRejectedCells(label)).toBe(translated);
  });
});

describe("explicit mapping on a re-parse", () => {
  it("keeps every column undecided after a delimiter or sheet change, and never calls mapColumn", async () => {
    let mapColumnCalls = 0;
    const defaults = {
      mapColumn: () => {
        mapColumnCalls++;
        return "name";
      },
    };
    const { result } = renderHook(() => useDataGridImportPreview({ mappingMode: "explicit", defaults }));
    await act(async () => result.current.loadFile(csv("Name;Notes\nAlice;hi"), targets));
    await act(async () => result.current.setDelimiter(";"));
    expect(result.current.preview?.mapping.every((entry) => entry.undecided)).toBe(true);
    const book = await workbookFile({ S1: [["Name"], ["Ada"]], S2: [["Notes"], ["x"]] });
    await act(async () => result.current.loadFile(book, targets));
    await act(async () => result.current.setSheetName("S2"));
    expect(result.current.preview?.mapping).toEqual([{ importColumnIndex: 0, gridColumnId: null, undecided: true }]);
    expect(mapColumnCalls).toBe(0);
  });
});
