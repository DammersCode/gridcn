import { describe, expect, it } from "vitest";
import { cellTypes, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { buildImportedRows } from "./build-imported-rows";
import { parseImportFile } from "./parse-import-file";
import { workbookFile } from "./xlsx-fixtures.test-helper";

type Row = Record<string, unknown>;

const builtinTypes = cellTypes as unknown as Record<string, CellType<Row, unknown, unknown>>;

const percentDe = { format: { style: "percent" }, locale: "de-DE" } as const;
const eurDe = { format: { style: "currency", currency: "EUR" }, locale: "de-DE" } as const;
const usd = { format: { style: "currency", currency: "USD" }, locale: "en-US" } as const;

function numberColumn(id: string, options: object): ColumnDef<Row, unknown> {
  return { id, accessorKey: id, type: "number", options } as ColumnDef<Row, unknown>;
}

async function importOne(cell: unknown, column: ColumnDef<Row, unknown>, processCellFromText?: (text: string, ctx: { fromText: (text: string) => unknown }) => unknown) {
  const parsed = await parseImportFile(await workbookFile({ Sheet1: [[cell]] }));
  const { rows, rejected } = await buildImportedRows<Row>({
    dataRows: parsed.rows,
    mapping: [{ importColumnIndex: 0, gridColumnId: column.id }],
    columns: [column],
    cellTypes: builtinTypes,
    createRow: () => ({}),
    processCellFromText,
  });
  return { text: parsed.rows[0]![0], value: rows[0]![column.id], rejected: rejected.length };
}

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
    const result = await importOne({ value: 1.799, style: { numFmt: '0.000 "€"' } }, numberColumn("n", eurDe), (text, ctx) => {
      seen.push(text);
      return ctx.fromText(text);
    });
    expect(seen).toEqual(["1.799 €"]);
    expect(result.value).toBe(1.799);
  });
});
