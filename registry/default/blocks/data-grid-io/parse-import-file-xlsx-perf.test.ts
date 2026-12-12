import { beforeAll, describe, expect, it } from "vitest";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { parseImportFile } from "./parse-import-file";
import { workbookFile } from "./xlsx-fixtures.test-helper";

let loopMs: number | undefined;
const calibrated = (cap: number) => budget({ floor: cap / 3, cap, k: 100, reference: (loopMs ??= plainLoopMs()) });

// The first parse loads the reader chunk and compiles it, a cost no timed parse below should carry.
beforeAll(async () => void (await parseImportFile(await workbookFile({ Sheet1: [[{ value: 1 }]] }))));

describe("parseImportFile — xlsx formatted text", () => {
  it("falls back to the raw value for a number format over 255 characters, without running it", async () => {
    const file = await workbookFile({ Sheet1: [[{ value: 1234.5, style: { numFmt: "0".repeat(100_000) } }]] });
    const started = performance.now();

    const result = await parseImportFile(file);

    expect(result.rows).toEqual([["1234.5"]]);
    expect(performance.now() - started).toBeLessThan(calibrated(1_500));
  });

  it("falls back to the raw value for a number format over 255 characters of unclosed [$ runs, without scanning it", async () => {
    const file = await workbookFile({ Sheet1: [Array.from({ length: 5 }, () => ({ value: 1234.5, style: { numFmt: "[$".repeat(50_000) } }))] });
    const started = performance.now();

    const result = await parseImportFile(file);

    expect(result.rows).toEqual([Array.from({ length: 5 }, () => "1234.5")]);
    // measured: about 50 ms; scanning the format takes many seconds
    expect(performance.now() - started).toBeLessThan(calibrated(1_500));
  });

  it("falls back to the raw value for a fraction format whose denominator search would stall the tab", async () => {
    const file = await workbookFile({ Sheet1: [[{ value: 0.3141592653, style: { numFmt: `# ?/${"?".repeat(16)}` } }]] });
    const started = performance.now();

    const result = await parseImportFile(file);

    expect(result.rows).toEqual([["0.3141592653"]]);
    expect(performance.now() - started).toBeLessThan(calibrated(500));
  });

  it.each([
    "# ?/[Red]?????????",
    "# ?[Red]/?????????",
    "# ?/_x?????????",
    "# ?_x/?????????",
    "# ?/*x?????????",
    "[>5]# ?/?????????",
    "# ?[$-409]/?????????",
    "# ?/[Color 3]?????????",
  ])("falls back to the raw value for the fraction format %s once hucre strips its decoration", async (numFmt) => {
    const file = await workbookFile({ Sheet1: [[{ value: 0.3141592653, style: { numFmt } }]] });
    const started = performance.now();

    const result = await parseImportFile(file);

    expect(result.rows).toEqual([["0.3141592653"]]);
    expect(performance.now() - started).toBeLessThan(calibrated(250));
  });

  it.each(['# ?"x"/?????????', "# ?\\/?????????", '# ??/?"x"????????', "# ?/\\??????????"])("formats %s, which hucre does not read as a fraction, within 250 ms", async (numFmt) => {
    const file = await workbookFile({ Sheet1: [[{ value: 0.3141592653, style: { numFmt } }]] });
    const started = performance.now();

    await parseImportFile(file);

    expect(performance.now() - started).toBeLessThan(calibrated(250));
  });
});

describe("parseImportFile — valueMode raw", () => {
  const raw = { valueMode: "raw" } as const;

  it("never evaluates a hostile number format", async () => {
    const hostile = `0${"0".repeat(300)}`;
    const file = await workbookFile({ Sheet1: [[{ value: 1.5, style: { numFmt: hostile } }, { value: 2, style: { numFmt: "0.00/????????" } }]] });
    const started = performance.now();

    await expect(parseImportFile(file, raw)).resolves.toMatchObject({ rows: [["1.5", "2"]] });
    expect(performance.now() - started).toBeLessThan(calibrated(1_000));
  });
});
