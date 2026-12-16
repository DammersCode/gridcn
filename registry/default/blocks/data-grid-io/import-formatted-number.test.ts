import { describe, expect, it } from "vitest";
import { cellTypes, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { buildImportedRows } from "./build-imported-rows";
import { parseImportFile } from "./parse-import-file";
import { workbookFile } from "./xlsx-fixtures.test-helper";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";

type Row = Record<string, unknown>;

const builtinTypes = cellTypes as unknown as Record<string, CellType<Row, unknown, unknown>>;

const percentDe = { format: { style: "percent" }, locale: "de-DE" } as const;
const eurDe = { format: { style: "currency", currency: "EUR" }, locale: "de-DE" } as const;
const usd = { format: { style: "currency", currency: "USD" }, locale: "en-US" } as const;

function numberColumn(id: string, options: object): ColumnDef<Row, unknown> {
  return { id, accessorKey: id, type: "number", options } as ColumnDef<Row, unknown>;
}

type ImportSetup = {
  processCellFromText?: (text: string, ctx: { fromText: (text: string) => unknown }) => unknown;
  transform?: (rows: string[][]) => string[][];
  types?: Record<string, CellType<Row, unknown, unknown>>;
  file?: File;
};

async function importOne(cell: unknown, column: ColumnDef<Row, unknown>, setup: ImportSetup = {}) {
  const parsed = await parseImportFile(setup.file ?? (await workbookFile({ Sheet1: [[cell]] })));
  const { rows, rejected } = await buildImportedRows<Row>({
    dataRows: setup.transform ? setup.transform(parsed.rows) : parsed.rows,
    mapping: [{ importColumnIndex: 0, gridColumnId: column.id }],
    columns: [column],
    cellTypes: setup.types ?? builtinTypes,
    createRow: () => ({}),
    processCellFromText: setup.processCellFromText,
  });
  return { text: parsed.rows[0]![0], value: rows[0]![column.id], rejected: rejected.length };
}

const trimEveryCell = (rows: string[][]) => rows.map((row) => row.map((cell) => cell.trim()));

describe("xlsx import of a formatted number into a number column", () => {
  it.each([
    [0.125, "0.000%", percentDe, "12.500%", 0.125],
    [12.34, "#,##0%", percentDe, "1,234%", 12.34],
    [1234, '#,##0 "€"', eurDe, "1,234 €", 1234],
    [1.799, '0.000 "€"', eurDe, "1.799 €", 1.799],
    [1234.5, '"$"#,##0.00', usd, "$1,234.50", 1234.5],
    [0.125, "0.0%", { format: { style: "percent" }, locale: "en-US" }, "12.5%", 0.125],
  ] as const)("imports the stored %s (format %s), never its text re-read in the column's locale", async (value, numFmt, options, text, expected) => {
    const result = await importOne({ value, style: { numFmt } }, numberColumn("n", options));
    expect(result.text).toBe(text);
    expect(result.value).toBe(expected);
  });

  it("keeps the result of formatted text the bare grammar reads", async () => {
    expect((await importOne({ value: 1234.5, style: { numFmt: "#,##0.00" } }, numberColumn("n", eurDe))).value).toBe(1234.5);
    expect((await importOne({ value: 0.125, style: { numFmt: "0.0" } }, numberColumn("n", eurDe))).value).toBe(0.1);
    expect((await importOne({ value: 12345.678, style: { numFmt: "0.00E+00" } }, numberColumn("n", usd))).value).toBe(12300);
  });

  it("keeps the stored number after the header row is cut off", async () => {
    const parsed = await parseImportFile(await workbookFile({ Sheet1: [["Price"], [{ value: 1.799, style: { numFmt: '0.000 "€"' } }]] }));
    const { rows } = await buildImportedRows<Row>({
      dataRows: parsed.rows.slice(1),
      mapping: [{ importColumnIndex: 0, gridColumnId: "n" }],
      columns: [numberColumn("n", eurDe)],
      cellTypes: builtinTypes,
      createRow: () => ({}),
    });
    expect(rows[0]!["n"]).toBe(1.799);
  });

  it("reads a text cell in the column's own locale", async () => {
    expect((await importOne("1.234,56 €", numberColumn("n", eurDe))).value).toBe(1234.56);
  });

  it("gives a text column the formatted text", async () => {
    expect((await importOne({ value: 1234.5, style: { numFmt: '"$"#,##0.00' } }, { id: "t", accessorKey: "t", type: "text" } as ColumnDef<Row, unknown>)).value).toBe("$1,234.50");
  });

  it("hands processCellFromText the formatted text and a fromText that reads the stored number", async () => {
    const seen: string[] = [];
    const result = await importOne({ value: 1.799, style: { numFmt: '0.000 "€"' } }, numberColumn("n", eurDe), {
      processCellFromText: (text, ctx) => {
        seen.push(text);
        return ctx.fromText(text);
      },
    });
    expect(seen).toEqual(["1.799 €"]);
    expect(result.value).toBe(1.799);
  });
});

describe("import rows without known provenance", () => {
  const percentCell = { value: 0.125, style: { numFmt: "0.000%" } };

  it("refuses formatted text of rows a hook rebuilt, never reading it in the column's locale", async () => {
    const result = await importOne(percentCell, numberColumn("n", percentDe), { transform: trimEveryCell });
    expect(result.value).toBeNull();
    expect(result.rejected).toBe(1);
  });

  it("keeps the stored number of rows a hook only filtered", async () => {
    expect((await importOne(percentCell, numberColumn("n", percentDe), { transform: (rows) => rows.filter(() => true) })).value).toBe(0.125);
  });

  it("refuses rebuilt rows for a type that wraps the built-in number fromText", async () => {
    const wrapped = { ...builtinTypes["number"]!, fromText: (text: string, options: unknown) => builtinTypes["number"]!.fromText(text, options) };
    const column = { ...numberColumn("n", percentDe), type: "money" } as ColumnDef<Row, unknown>;
    const types = { ...builtinTypes, money: wrapped };
    expect((await importOne(percentCell, column, { transform: trimEveryCell, types })).value).toBeNull();
    expect((await importOne(percentCell, column, { types })).value).toBeNull();
  });

  it("gives a custom type with its own parser no format and locale for a cell that is not the file's own text", async () => {
    const seen: unknown[] = [];
    const own = { ...builtinTypes["text"]!, fromText: (text: string, options: unknown) => (seen.push(options), text) };
    const column = { id: "m", accessorKey: "m", type: "money", options: { ...eurDe, parseLocale: "de-DE" } } as unknown as ColumnDef<Row, unknown>;
    const types = { ...builtinTypes, money: own };
    await importOne("1,5", column, { types });
    await importOne("1,5", column, { types, transform: trimEveryCell });
    expect(seen).toEqual([column.options, { format: undefined, locale: undefined, parseLocale: "de-DE" }]);
  });

  it("refuses a hook's own text in place of a cell's text, also through ctx.fromText", async () => {
    const result = await importOne(percentCell, numberColumn("n", percentDe), { processCellFromText: (text, ctx) => ctx.fromText(` ${text}`) });
    expect(result.value).toBeNull();
  });

  it("keeps plain number text of rebuilt rows", async () => {
    expect((await importOne({ value: 1234.5, style: { numFmt: "#,##0.00" } }, numberColumn("n", eurDe), { transform: trimEveryCell })).value).toBe(1234.5);
  });

  it("reads bare grouped csv text in the column's locale, and an exported value back to itself", async () => {
    const localeOnly = numberColumn("n", { locale: "de-DE" });
    const csv = (text: string) => new File([`${text}\n`], "n.csv", { type: "text/csv" });
    expect((await importOne(null, localeOnly, { file: csv("1.234") })).value).toBe(1234);
    expect((await importOne(null, localeOnly, { file: csv(builtinTypes["number"]!.toText(1.234, { locale: "de-DE" })) })).value).toBe(1.234);
    expect((await importOne({ value: 1.234, style: { numFmt: "0.000" } }, localeOnly)).value).toBe(1.234);
  });

  it("reads csv text in the column's locale, and refuses it after a hook rebuilt the rows", async () => {
    const file = new File(['"1.234,56 €"\n'], "prices.csv", { type: "text/csv" });
    expect((await importOne(null, numberColumn("n", eurDe), { file })).value).toBe(1234.56);
    expect((await importOne(null, numberColumn("n", eurDe), { file, transform: trimEveryCell })).value).toBeNull();
  });

  it.each([
    [0.5, "h:mm"],
    [0.5, "mm:ss"],
    [0.5, "# ?/?"],
    [1.5, "# ?/?"],
    [45306, "d \"days\""],
  ])("refuses %s under the date, time, or fraction format %s as before", async (value, numFmt) => {
    const result = await importOne({ value, style: { numFmt } }, numberColumn("n", eurDe));
    expect(result.value, String(result.text)).toBeNull();
  });
});

describe("xlsx import of a formatted date into a date column", () => {
  const dateColumn = { id: "d", accessorKey: "d", type: "date" } as ColumnDef<Row, unknown>;

  it.each([
    ["dd/mm/yyyy", new Date(Date.UTC(2024, 0, 5)), "05/01/2024", "2024-01-05"],
    ["dd/mm/yyyy", new Date(Date.UTC(2024, 0, 15)), "15/01/2024", "2024-01-15"],
    ["d.m.yyyy hh:mm", new Date(Date.UTC(2024, 0, 15, 13, 30)), "15.1.2024 13:30", "2024-01-15"],
  ] as const)("imports the stored date under the format %s, never its text", async (numFmt, value, text, expected) => {
    const result = await importOne({ value, style: { numFmt } }, dateColumn);
    expect(result.text).toBe(text);
    expect(result.value).toBe(expected);
  });

  it("keeps the formatted text in a text column", async () => {
    const textColumn = { id: "t", accessorKey: "t" } as ColumnDef<Row, unknown>;
    expect((await importOne({ value: new Date(Date.UTC(2024, 0, 15)), style: { numFmt: "dd/mm/yyyy" } }, textColumn)).value).toBe("15/01/2024");
  });

  it.each([
    ["dd/mm/yyyy", new Date(Date.UTC(2024, 0, 5)), "2024-01-05T05:00:00.000Z"],
    ["d.m.yyyy hh:mm", new Date(Date.UTC(2024, 0, 15, 13, 30)), "2024-01-15T18:30:00.000Z"],
  ] as const)("imports the stored date and time under the format %s as wall time in the dateTime column zone", async (numFmt, value, expected) => {
    const column = { id: "at", accessorKey: "at", type: "dateTime", options: { timeZone: "America/New_York" } } as ColumnDef<Row, unknown>;
    const types = { ...builtinTypes, dateTime: dateTimeCellType as unknown as CellType<Row, unknown, unknown> };
    expect((await importOne({ value, style: { numFmt } }, column, { types })).value).toBe(expected);
  });
});
