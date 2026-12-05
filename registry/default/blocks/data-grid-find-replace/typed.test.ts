import { describe, expect, it } from "vitest";
import { at, isRecord } from "./typed";

describe("data-grid-find-replace typed helpers", () => {
  it("at returns an element in range and throws on a missing one", () => {
    expect(at(["a", "b"], 1)).toBe("b");
    expect(at([0], 0)).toBe(0);
    expect(() => at(["a"], 1)).toThrow(RangeError);
    expect(() => at(["a"], -1)).toThrow(RangeError);
  });

  it("isRecord is true only for non-null objects", () => {
    expect(isRecord({ id: "a" })).toBe(true);
    expect(isRecord([])).toBe(true);
    for (const value of [null, undefined, 1, "x", true]) expect(isRecord(value)).toBe(false);
  });
});
