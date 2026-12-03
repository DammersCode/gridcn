import { describe, expect, it } from "vitest";
import { defaultGetRowId } from "@/registry/default/blocks/data-grid/store/types";

describe("defaultGetRowId", () => {
  it("returns a string or number id as a string", () => {
    expect(defaultGetRowId({ id: 7 })).toBe("7");
  });

  it("names the data index and the keys of the row, never its values", () => {
    const row = { orderNumber: "secret-value", symbol: "X" };
    expect(() => defaultGetRowId(row, 37)).toThrow(/data index 37.*keys: orderNumber, symbol/);
    expect(() => defaultGetRowId(row, 37)).not.toThrow(/secret-value/);
  });

  it("lists at most 20 keys and counts the rest", () => {
    const row = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]));
    const message = (() => { try { return defaultGetRowId(row, 0); } catch (e) { return (e as Error).message; } })();
    expect(message).toContain("k19");
    expect(message).not.toContain("k20,");
    expect(message).toContain("and 280 more");
  });
});
