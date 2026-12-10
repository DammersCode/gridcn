import { afterEach, describe, expect, it } from "vitest";

import { cleanup } from "@testing-library/react";
import { 
  dateCellType } from "./cell-types";

import { UnparseableTextError } from "./safe-from-text";
import { bestMs, budget } from "../test/perf-budget.test-helper";

afterEach(cleanup);

describe("dateCellType value pipeline", () => {
  it.each([
    ["a run of spaces", () => "a" + " ".repeat(1e5) + "a"],
    ["repeated time starts", () => " 1:11".repeat(2e4) + "\na"],
  ])("fromText parses %s in linear time", (_name, make) => {
    const text = make();
    const reference = bestMs(() => text.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0));
    const start = performance.now();
    expect(() => dateCellType.fromText(text)).toThrow(UnparseableTextError);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(budget({ floor: 20, cap: 50, k: 20, reference, ciFactor: 1 }));
  });
});
