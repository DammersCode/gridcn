import { describe, expect, it, vi } from "vitest";
import { parseClipboardHtml, parseClipboardText } from "./parse-clipboard";
import { serializeCells } from "./serialize-cells";
import { bestMs, fastestRatio, plainTsvSplit } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

function makeTsv(rows: number, cols: number): string {
  const lines: string[] = [];
  for (let r = 0; r < rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < cols; c++) {
      cells.push(`row${r}-col${c}-value`);
    }
    lines.push(cells.join("\t"));
  }
  return lines.join("\n");
}

describe("parseClipboardText perf", () => {
  it("parses a 20k x 10 TSV payload within a few plain splits of the same text", () => {
    const text = makeTsv(20_000, 10);
    let result: string[][] = [];
    const parseMs = bestMs(() => (result = parseClipboardText(text)));
    const splitMs = bestMs(() => plainTsvSplit(text));
    expect(result.length).toBe(20_000);
    // Idle runs measured 1.5, 2.1 under coverage; a parse that concatenates char by char measured 6.6.
    expect(parseMs / splitMs, `parse ${parseMs.toFixed(1)} ms, split ${splitMs.toFixed(1)} ms`).toBeLessThan(4);
  });
});

describe("parseClipboardHtml perf", () => {
  it("reads the grid's own plain cells at about the cost of cells without the raw attribute", () => {
    const cells = Array.from({ length: 400 }, (_, r) => Array.from({ length: 5 }, (_, c) => `row${r}-col${c} ${"a longer note ".repeat(150)}end`));
    const own = serializeCells(cells).html;
    const documents = new Map([own, own.replace(/ data-gridcn-raw="[^"]*"/g, "")].map((html) => [html, new DOMParser().parseFromString(html, "text/html")]));
    // the parse itself is the platform's work, so the timed calls get a parsed document
    const parse = vi.spyOn(DOMParser.prototype, "parseFromString").mockImplementation((html) => documents.get(html) ?? new Document());
    const [ownHtml = "", foreignHtml = ""] = documents.keys();
    expect(parseClipboardHtml(ownHtml)).toEqual(cells);
    const { ratio, subjectMs, referenceMs } = fastestRatio(() => parseClipboardHtml(ownHtml), () => parseClipboardHtml(foreignHtml), { warmup: 2, rounds: 7 });
    parse.mockRestore();
    // Idle runs measured 0.7 to 0.8; a trust check through innerHTML on every cell measured 1.5 to 2.1.
    expect(ratio, `own ${subjectMs.toFixed(2)} ms, foreign ${referenceMs.toFixed(2)} ms`).toBeLessThan(1.15);
  }, 30_000);
});
