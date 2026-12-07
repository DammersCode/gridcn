import fc from "fast-check";
import { vi, describe, expect, it } from "vitest";
import { parseImportFile } from "./parse-import-file";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const RUNS = { seed: 20261207, numRuns: 100 };

const cellArb = fc.array(fc.constantFrom("a", "Z", "1", " ", ",", ";", '"', "\n", "\r\n", "\t", "é", "日"), { maxLength: 5 }).map((parts) => parts.join(""));
// a lone empty cell would write a blank line, which the parser skips
const rowsArb = fc.integer({ min: 1, max: 4 }).chain((width) => fc.array(fc.array(cellArb, { minLength: width, maxLength: width }), { minLength: 1, maxLength: 5 }).filter((rows) => rows.every((row) => row.join("") !== "")));

// RFC 4180 written independently of the exporter: quote a field that holds a quote, comma, or line break
const field = (cell: string, quoteAll: boolean) => (quoteAll || /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

describe("CSV import", () => {
  it("reads back the rows of any RFC 4180 text, whatever line end it uses and wherever a quoted line break sits", async () => {
    await fc.assert(
      fc.asyncProperty(rowsArb, fc.constantFrom("\n", "\r\n"), fc.boolean(), async (rows, lineEnd, quoteAll) => {
        const text = rows.map((row) => row.map((cell) => field(cell, quoteAll)).join(",")).join(lineEnd);
        const parsed = await parseImportFile(new File([text], "rows.csv", { type: "text/csv" }), { csvDelimiter: "," });
        expect(parsed.rows).toEqual(rows);
      }),
      RUNS,
    );
  });
});
