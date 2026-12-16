

import { beforeAll, describe, expect, it } from "vitest";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { parseImportFile } from "./parse-import-file";
import { forgedBoundSheetOffsets, forgedXlsFile, inlineCell, withEntries, workbookFile, worksheetXml, xlsxWithWorksheet } from "./xlsx-fixtures.test-helper";

const MIB = 1024 * 1024;

let loopMs: number | undefined;
const calibrated = (cap: number) => budget({ floor: cap / 3, cap, k: 100, reference: (loopMs ??= plainLoopMs()) });

// The first parse loads the reader chunk and compiles it, a cost no timed parse below should carry.
beforeAll(async () => void (await parseImportFile(await workbookFile({ Sheet1: [[{ value: 1 }]] }))));

async function expectFastRejection(parse: Promise<unknown>, message: string, budgetMs: number): Promise<void> {
  const started = performance.now();
  await expect(parse).rejects.toThrow(message);
  expect(performance.now() - started).toBeLessThan(calibrated(budgetMs));
}

describe("parseImportFile — hostile xlsx", () => {
  it("rejects a zip bomb whose worksheet inflates past the default decompression cap", async () => {
    const file = await xlsxWithWorksheet(worksheetXml(`<row r="1">${inlineCell("A1", "a")}</row>`), 257 * 1024 * 1024);
    expect(file.size).toBeLessThan(1024 * 1024);

    await expectFastRejection(parseImportFile(file), "part-too-large", 3_000);
  }, 20_000);

  it("rejects a zip bomb whose worksheet claims a small size and inflates past it", async () => {
    const file = await xlsxWithWorksheet(worksheetXml(`<row r="1">${inlineCell("A1", "a")}</row>`), 100 * 1024 * 1024, 1024 * 1024);

    await expectFastRejection(parseImportFile(file), "part-too-large", 3_000);
  }, 20_000);

  it("rejects the 311 KB zip bomb that inflates to 300 MB under a lower maxDecompressedBytes", async () => {
    const file = await xlsxWithWorksheet(worksheetXml(`<row r="1">${inlineCell("A1", "a")}</row>`), 300 * 1024 * 1024);
    expect(file.size).toBeLessThan(400 * 1024);

    await expectFastRejection(parseImportFile(file, { maxDecompressedBytes: 64 * 1024 * 1024 }), "part-too-large", 2_000);
  }, 20_000);

  describe("per-entry cap of maxCells * 10 bytes + 1 MiB", () => {
    const SMALL = { maxCells: 100_000 };
    const sheet = worksheetXml(`<row r="1">${inlineCell("A1", "a")}</row>`);
    const sheetPath = "xl/worksheets/sheet1.xml";

    it("rejects a worksheet padded past the cap", async () => {
      await expectFastRejection(parseImportFile(await xlsxWithWorksheet(sheet, 8 * MIB), SMALL), "part-too-large", 1_000);
    });

    it("rejects a worksheet that declares a small size and inflates past the cap", async () => {
      await expectFastRejection(parseImportFile(await xlsxWithWorksheet(sheet, 8 * MIB, 1024), SMALL), "part-too-large", 1_000);
    });

    it("rejects a worksheet whose central directory declares size 0", async () => {
      const file = await withEntries(await xlsxWithWorksheet(sheet, 8 * MIB), {}, { [sheetPath]: 0 }, { centralOnly: [sheetPath] });

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects a worksheet that keeps its sizes in a data descriptor", async () => {
      const file = await withEntries(await xlsxWithWorksheet(sheet, 8 * MIB), {}, { [sheetPath]: 0 }, { descriptor: [sheetPath] });

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects a stored worksheet that under-declares its size", async () => {
      const file = await withEntries(await xlsxWithWorksheet(sheet, 8 * MIB), {}, { [sheetPath]: 1024 }, { stored: [sheetPath] });

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects a worksheet no relationship points at, so a decoy relationship cannot hide it", async () => {
      const base = await workbookFile({ Sheet1: [["a"]] });
      const file = await withEntries(base, { "xl/data/huge.xml": new Uint8Array(8 * MIB).fill(0x20) });

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects an oversized worksheet in a workbook whose workbook part is UTF-16", async () => {
      const utf16 = new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...'<workbook><sheets><sheet name="a" r:id="rId1"/></sheets></workbook>'].map((char) => char.charCodeAt(0))).buffer)]);
      const file = await withEntries(await xlsxWithWorksheet(sheet, 8 * MIB), { "xl/workbook.xml": utf16 });

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects 300,000 styled empty cells, 10 bytes each, before building 300,000 map entries", async () => {
      const cells = '<c s="0"/>'.repeat(300_000);
      const file = await xlsxWithWorksheet(worksheetXml(`<row r="1">${cells}</row>`));

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects 300,000 minimal 15-byte cells", async () => {
      const cells = "<c><v>1</v></c>".repeat(300_000);
      const file = await xlsxWithWorksheet(worksheetXml(`<row r="1">${cells}</row>`));

      await expectFastRejection(parseImportFile(file, SMALL), "part-too-large", 1_000);
    });

    it("rejects a 220 KB file of 10 million styled empty cells at the default limits, without building them", async () => {
      const cells = '<c s="0"/>'.repeat(10_000_000);
      const file = await xlsxWithWorksheet(worksheetXml(`<row r="1">${cells}</row>`));
      expect(file.size).toBeLessThan(400 * 1024);

      await expectFastRejection(parseImportFile(file), "part-too-large", 500);
    }, 60_000);
  });
  it("rejects a forged A1 + XFD1048576 box before building the grid", async () => {
    const sheet = worksheetXml(`<row r="1">${inlineCell("A1", "a")}</row><row r="1048576">${inlineCell("XFD1048576", "b")}</row>`);
    const file = await xlsxWithWorksheet(sheet);

    await expectFastRejection(parseImportFile(file), "import-too-many-cells", 2_000);
  }, 5_000);

  it("rejects a sparse two-cell sheet (A1 + CV1000000) before building the grid", async () => {
    const sheet = worksheetXml(`<row r="1">${inlineCell("A1", "a")}</row><row r="1000000">${inlineCell("CV1000000", "b")}</row>`);
    const file = await xlsxWithWorksheet(sheet);
    expect(file.size).toBeLessThan(64 * 1024);

    await expectFastRejection(parseImportFile(file), "import-too-many-cells", 2_000);
  }, 5_000);

  it("rejects a sheet of far-right cells without padding every row out to column XFD", async () => {
    let rows = "";
    for (let r = 1; r <= 20_000; r++) rows += `<row r="${r}">${inlineCell(`XFD${r}`, "x")}</row>`;
    const file = await xlsxWithWorksheet(worksheetXml(rows));
    expect(file.size).toBeLessThan(256 * 1024);

    await expectFastRejection(parseImportFile(file), "import-too-many-cells", 1_500);
  }, 5_000);
});

describe("parseImportFile — legacy xls", () => {
  it("rejects a forged workbook whose sheets each fit the cell limit but together exceed it, before hucre pads them", async () => {
    const file = forgedXlsFile({ sheets: 4, cell: { row: 19_000, col: 255 } });

    await expectFastRejection(parseImportFile(file), "import-too-many-cells", 1_000);
  });

  it("rejects a forged workbook with a single cell at the far corner of the BIFF8 grid", async () => {
    await expectFastRejection(parseImportFile(forgedXlsFile({ sheets: 1, cell: { row: 65_535, col: 255 } })), "import-too-many-cells", 1_000);
  });

  describe("the pre-scan reads the workbook as hucre does", () => {
    const hostile = { sheets: 4, cell: { row: 19_000, col: 255 } };

    it("treats a globals BOF without a version as BIFF8", async () => {
      await expectFastRejection(parseImportFile(forgedXlsFile({ ...hostile, globalsBofLength: 0 })), "import-too-many-cells", 500);
    });

    it("counts the cells after a sheet start that is not a BOF", async () => {
      await expectFastRejection(parseImportFile(forgedXlsFile({ ...hostile, junkBeforeWorksheet: true })), "import-too-many-cells", 500);
    });

    it("rejects two Workbook streams, whichever one hucre would read", async () => {
      await expectFastRejection(parseImportFile(forgedXlsFile({ ...hostile, decoyWorkbook: true })), "unreadable-xls", 500);
    });

    it("rejects a Workbook size past the mini stream before it allocates that size", async () => {
      const file = forgedXlsFile({ sheets: 1, cell: { row: 0, col: 0 }, mini: true, forgery: { miniCutoff: 0xffffffff, workbookSize: 0xfffffffe } });

      await expectFastRejection(parseImportFile(file), "unreadable-xls", 500);
    });

    it("rejects another stream whose sector chain loops", async () => {
      const file = forgedXlsFile({ sheets: 1, cell: { row: 0, col: 0 }, forgery: { cycleStream: "Loop", miniCutoff: 1 } });

      await expectFastRejection(parseImportFile(file), "unreadable-xls", 500);
    });

    it("rejects a workbook with more records than its cell limit can need, before hucre builds one object per record", async () => {
      const file = forgedXlsFile({ sheets: 1, cell: { row: 0, col: 0 }, junkRecords: 120_000 });

      await expectFastRejection(parseImportFile(file, { maxCells: 10 }), "import-too-many-cells", 500);
      await expect(parseImportFile(file)).resolves.toMatchObject({ rows: [["1"]] });
    });

    it("rejects 300 sheets that start at different records of one stream, so scanning them cannot go quadratic", async () => {
      const names = Array.from({ length: 300 }, (_, i) => `S${i}`);
      const file = forgedXlsFile({ sheets: 300, cell: { row: 0, col: 0 }, sheetOffsets: forgedBoundSheetOffsets(names) });

      await expectFastRejection(parseImportFile(file), "unreadable-xls", 500);
    });
  });
});
