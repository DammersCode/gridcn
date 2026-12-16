import fc from "fast-check";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { numberCellType, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { guessImportColumnType, importColumnId, importNewColumns, MAX_IMPORT_COLUMN_ID_LENGTH } from "./import-new-columns";
import { useDataGridImportPreview, type ImportTargetColumn } from "./use-data-grid-import";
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

describe("importNewColumns", () => {
  it("guesses each column type once per file, so a mapping edit reads no row again", () => {
    let reads = 0;
    const rows = new Proxy(Array.from({ length: 50 }, (_, i) => [String(i), "x"]), {
      get: (target, key, receiver) => {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    const mapping = [{ importColumnIndex: 0, gridColumnId: null, newColumn: true }, { importColumnIndex: 1, gridColumnId: null, newColumn: true }];
    const first = importNewColumns(mapping, ["Age", "Name"], rows, new Set());
    expect(first.map((column) => column.type)).toEqual(["number", "text"]);
    reads = 0;
    importNewColumns([mapping[0]!], ["Age", "Name"], rows, new Set());
    expect(reads).toBe(0);
  });
});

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
