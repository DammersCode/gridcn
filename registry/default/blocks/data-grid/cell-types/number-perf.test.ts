import { describe, expect, it } from "vitest";
import { numberCellType } from "./number";
import { bestMs, budget } from "../test/perf-budget.test-helper";

const fromText = numberCellType.fromText;
type NumberOptions = Parameters<typeof fromText>[1];

const plainScanMs = (...texts: string[]) =>
  bestMs(() => {
    let sum = 0;
    for (const text of texts) for (let i = 0; i < text.length; i++) sum += text.charCodeAt(i);
    return sum;
  });

describe("number fromText input validation", () => {
  it("rejects a long digit run with a trailing letter in linear time", () => {
    const text = `${"1".repeat(200_000)}x`;
    const reference = plainScanMs(text);
    const ms = bestMs(() => expect(() => fromText(text, undefined)).toThrow(), 3);
    expect(ms, `reference ${reference}`).toBeLessThan(budget({ floor: 50, cap: 500, k: 200, reference, ciFactor: 1 }));
  });
});

describe("number fromText of the column's own formatted text", () => {
  const usd: NumberOptions = { format: { style: "currency", currency: "USD" }, locale: "en-US" };
  const percentUs: NumberOptions = { format: { style: "percent" }, locale: "en-US" };

  it("refuses a long affixed digit run in linear time", () => {
    const usdText = `$${"1".repeat(200_000)}`;
    const percentText = `${"1,".repeat(100_000)}1%`;
    const reference = plainScanMs(usdText, percentText);
    const ms = bestMs(() => {
      expect(() => fromText(usdText, usd)).toThrow();
      expect(() => fromText(percentText, percentUs)).toThrow();
    }, 3);
    // Measured about 0.3 ms locally (best of 3); the 64-character bound refuses before any scan.
    expect(ms, `reference ${reference}`).toBeLessThan(budget({ floor: 50, cap: 500, k: 200, reference }));
  });
});
