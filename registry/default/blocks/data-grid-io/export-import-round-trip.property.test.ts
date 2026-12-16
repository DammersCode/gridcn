import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDataGridStore } from "@/registry/default/blocks/data-grid/store/create-store";
import type { InternalSyncProps } from "@/registry/default/blocks/data-grid/store/types";
import { cellTypes } from "@/registry/default/blocks/data-grid/cell-types";
import { buildImportedRows } from "./build-imported-rows";
import { buildCsv, buildXlsx } from "./export-grid";
import { parseImportFile } from "./parse-import-file";

type Row = { id: string; text: string; longText: string; url: string | null; number: number | null; checkbox: boolean; select: string | null; date: string | null };

const RUNS = { seed: 20261206, numRuns: 40 };
const CHOICES = ["red", "green", "=blue"];
const TYPES = ["text", "longText", "url", "number", "checkbox", "select", "date"] as const;

const columns = TYPES.map((type) => ({
  id: type,
  header: type,
  accessorKey: type,
  type,
  ...(type === "select" ? { options: { choices: CHOICES.map((value) => ({ value, label: value })) } } : {}),
}));

const tricky = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.constantFrom("", " ", "=1+1", "+1", "-1", "@SUM(A1)", "=HYPERLINK(\"x\")", "'quoted", "a,b", 'say "hi"', "line1\nline2", "\ttab", "00123", "1e5", "TRUE", "Ünïcödé 日本", "'=1+1", "'+1", "'-1", "'@x", "''=x"),
  fc.string({ minLength: 300, maxLength: 400 }),
);
const rowArb = fc.record({
  text: tricky,
  longText: tricky,
  url: fc.constantFrom(null, "https://example.com/a?b=1&c=2", "mailto:a@example.com", "=cmd", "-x"),
  number: fc.option(fc.oneof(fc.integer({ min: -1_000_000, max: 1_000_000 }), fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }).map((n) => Math.round(n * 100) / 100)).map((n) => n || 0), { nil: null }),
  checkbox: fc.boolean(),
  select: fc.option(fc.constantFrom(...CHOICES), { nil: null }),
  date: fc.option(fc.date({ min: new Date("1900-01-01T00:00:00Z"), max: new Date("2100-12-31T00:00:00Z"), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10)), { nil: null }),
});
const dataArb = fc.array(rowArb, { minLength: 1, maxLength: 8 }).map((rows) => rows.map((row, i): Row => ({ id: `r${i}`, ...row })));

function makeState(data: readonly Row[], locale: string) {
  return createDataGridStore({ defaultData: data, columns, getRowId: (row: Row) => row.id, locale } as unknown as InternalSyncProps).getState();
}

async function reimport(state: ReturnType<typeof makeState>, file: File): Promise<Partial<Row>[]> {
  const parsed = await parseImportFile(file);
  expect(parsed.rows[0]).toEqual([...TYPES]);
  const built = await buildImportedRows<Partial<Row>>({
    dataRows: parsed.rows.slice(1),
    mapping: TYPES.map((_, importColumnIndex) => ({ importColumnIndex, gridColumnId: TYPES[importColumnIndex]! })),
    columns: state.visibleColumns as never,
    cellTypes: state.cellTypes as never,
    createRow: () => ({}),
  });
  expect(built.rejected).toEqual([]);
  return built.rows;
}

const localeArb = fc.constantFrom("en-US", "de-DE", "fr-FR", "ja-JP", "ar-EG", "hi-IN");
const withoutIds = (data: readonly Row[]) => data.map(({ id: _id, ...rest }) => rest);

describe("export then import keeps every built-in cell type", () => {
  it("covers every built-in cell type", () => {
    expect([...TYPES].sort()).toEqual(Object.keys(cellTypes).sort());
  });

  it("round-trips through CSV", async () => {
    await fc.assert(
      fc.asyncProperty(dataArb, localeArb, async (data, locale) => {
        const state = makeState(data, locale);
        const rows = await reimport(state, new File([buildCsv(state)], "export.csv", { type: "text/csv" }));
        expect(rows).toEqual(withoutIds(data));
      }),
      RUNS,
    );
  });

  it("round-trips through XLSX", async () => {
    await fc.assert(
      fc.asyncProperty(dataArb, localeArb, async (data, locale) => {
        const state = makeState(data, locale);
        const rows = await reimport(state, new File([await buildXlsx(state)], "export.xlsx"));
        expect(rows).toEqual(withoutIds(data));
      }),
      { ...RUNS, numRuns: 20 },
    );
  });
});


describe("import reads a signed number as a number", () => {
  const numberOnly = [{ id: "number", header: "number", accessorKey: "number", type: "number" as const }];
  const importNumbers = async (cells: readonly string[]) => {
    const state = createDataGridStore({ defaultData: [], columns: numberOnly, getRowId: (row: { id: string }) => row.id } as unknown as InternalSyncProps).getState();
    const parsed = await parseImportFile(new File([["number", ...cells].join("\n")], "signed.csv", { type: "text/csv" }));
    const built = await buildImportedRows<{ number?: number | null }>({
      dataRows: parsed.rows.slice(1),
      mapping: [{ importColumnIndex: 0, gridColumnId: "number" }],
      columns: state.visibleColumns as never,
      cellTypes: state.cellTypes as never,
      createRow: () => ({}),
    });
    return built;
  };

  it("reads a leading plus or minus sign", async () => {
    const built = await importNumbers(["+5", "-5", "-1.5", "+0.25", "+1e3"]);
    expect(built.rejected).toEqual([]);
    expect(built.rows.map((row) => row.number)).toEqual([5, -5, -1.5, 0.25, 1000]);
  });

  it("round-trips any number written with an explicit sign", async () => {
    const amount = fc.integer({ min: -1_000_000, max: 1_000_000 }).map((cents) => cents / 100);
    await fc.assert(
      fc.asyncProperty(fc.array(amount, { minLength: 1, maxLength: 12 }), async (amounts) => {
        const built = await importNumbers(amounts.map((n) => (n < 0 ? `${n}` : `+${n}`)));
        expect(built.rejected).toEqual([]);
        expect(built.rows.map((row) => row.number)).toEqual(amounts.map((n) => n || 0));
      }),
      RUNS,
    );
  });
});
