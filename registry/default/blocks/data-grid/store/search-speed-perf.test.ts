import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { textAccessorFor } from "./text-accessor";

import { bestMs } from "../test/perf-budget.test-helper";

type Row = { id: string; text: unknown; num: unknown; flag: unknown; pick: unknown; when: unknown; calc: string };
const CHOICES = [{ value: "v1", label: "Cherry" }, { value: "v2", label: "Plum" }, { value: "v3", label: "Fig" }];
const columns = [
  { id: "text", header: "Text", accessorKey: "text" },
  { id: "num", header: "Num", accessorKey: "num", type: "number" },
  { id: "flag", header: "Flag", accessorKey: "flag", type: "checkbox" },
  { id: "pick", header: "Pick", accessorKey: "pick", type: "select", options: { choices: CHOICES } },
  { id: "when", header: "When", accessorKey: "when" },
  { id: "calc", header: "Calc", accessorFn: (row: unknown) => { if ((row as Row).calc === "boom") throw new Error("boom"); return (row as Row).calc; } },
];
const PICKS = ["v1", "v2", "v3", "v9", null];

let frames: (() => void)[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());

describe("search scale", () => {
  const dataOf = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, text: `${["Bold", "Swift", "Quick"][i % 3]} ${["Bear", "Wolf", "Lion", "Eagle"][i % 4]}`, num: i % 97, flag: i % 2 === 0, pick: PICKS[i % 5], when: `2020-0${(i % 9) + 1}-05`, calc: "plain" })) as Row[];
  const needles = ["sw", "qu", "ea", "li", "ol", "wo", "ge", "lo", "ar", "ic", "if", "ig"];

  function scanTimes(count: number) {
    const data = dataOf(count);
    const scope = {};
    const rows = Array.from({ length: count }, (_, i) => i);
    const dictionaryScan = textAccessorFor(columns, data, undefined, scope);
    const fullScan = { ...textAccessorFor(columns, data, undefined, scope), searchRows: undefined };
    const matcherFor = (needle: string) => (text: string) => text.toLowerCase().includes(needle);
    let next = 0;
    dictionaryScan.searchRows?.(columns.map((c) => c.id), matcherFor("zz"), rows);
    const fast = bestMs(() => dictionaryScan.searchRows?.(columns.map((c) => c.id), matcherFor(needles[next++ % needles.length] as string), rows), 6);
    const slow = bestMs(() => {
      const test = matcherFor(needles[next++ % needles.length] as string);
      return rows.filter((row) => columns.some((c) => test(fullScan.getSearchText?.(row, c.id) ?? "")));
    }, 6);
    return { fast, slow };
  }

  it("scans new needles over dictionaries faster than reading every cell, and in linear time", () => {
    const small = scanTimes(1_000);
    const large = scanTimes(100_000);
    expect(large.fast / large.slow, `fast ${large.fast.toFixed(1)} ms, full ${large.slow.toFixed(1)} ms`).toBeLessThan(0.5);
    expect(large.fast / Math.max(small.fast, 0.01), `1k ${small.fast.toFixed(3)} ms, 100k ${large.fast.toFixed(1)} ms`).toBeLessThan(400);
  });
});
