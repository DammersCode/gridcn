import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseClipboardHtml, parseClipboardText } from "./parse-clipboard";
import { serializeCells } from "./serialize-cells";

const RUNS = { seed: 20261206, numRuns: 300 };

const text = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom("", " ", "  two  spaces", "a\tb", "line1\nline2", "cr\r\nlf", 'say "hi"', "\"", "<b>tag</b>", "&amp;", "=1+1", "-5", "@x", "'quoted", "Ünïcödé 日本 😀"),
);
const gridArb = fc.integer({ min: 1, max: 4 }).chain((width) => fc.array(fc.array(text, { minLength: width, maxLength: width }), { minLength: 1, maxLength: 4 }));

describe("copy then paste inside the grid", () => {
  it("keeps every cell through the HTML payload, with and without formula guards", () => {
    fc.assert(
      fc.property(gridArb, fc.boolean(), (cells, sanitizeFormulas) => {
        expect(parseClipboardHtml(serializeCells(cells, { sanitizeFormulas }).html)).toEqual(cells);
      }),
      RUNS,
    );
  });

  it("keeps every cell through the text payload unless the last row is blank", () => {
    fc.assert(
      fc.property(gridArb, (cells) => {
        // like Excel, a text payload drops one trailing line break, so a blank last row cannot survive
        fc.pre(cells.at(-1)!.some((cell) => cell !== ""));
        expect(parseClipboardText(serializeCells(cells).text)).toEqual(cells);
      }),
      RUNS,
    );
  });
});
