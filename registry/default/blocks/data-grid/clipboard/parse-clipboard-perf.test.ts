import { describe, expect, it } from "vitest";
import { parseClipboardText } from "./parse-clipboard";
import { bestMs, plainTsvSplit } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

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
