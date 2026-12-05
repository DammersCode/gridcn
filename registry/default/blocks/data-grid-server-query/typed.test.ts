import { describe, expect, it } from "vitest";
import { getOrThrow, isRecord } from "./typed";

describe("server-query typed helpers", () => {
  it("isRecord is true only for non-null, non-array objects", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    for (const value of [null, undefined, 1, "x", [], [1]]) expect(isRecord(value)).toBe(false);
  });

  it("getOrThrow returns a stored value, undefined included, and throws on a missing key", () => {
    const map = new Map<string, number | undefined>([["a", 1], ["u", undefined]]);
    expect(getOrThrow(map, "a")).toBe(1);
    expect(getOrThrow(map, "u")).toBeUndefined();
    expect(() => getOrThrow(map, "b")).toThrow(RangeError);
  });
});
