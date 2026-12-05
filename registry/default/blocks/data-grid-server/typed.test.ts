import { describe, expect, it } from "vitest";
import { at, isDefined, isRecord, isThenable } from "./typed";

describe("data-grid-server typed helpers", () => {
  it("at returns an element in range and throws on a missing one", () => {
    expect(at(["a", "b"], 1)).toBe("b");
    expect(at([0], 0)).toBe(0);
    expect(() => at(["a"], 1)).toThrow(RangeError);
    expect(() => at(["a"], -1)).toThrow(RangeError);
  });

  it("isDefined drops only undefined", () => {
    expect([0, undefined, null, "", 2].filter(isDefined)).toEqual([0, null, "", 2]);
  });

  it("isRecord is true only for non-null objects", () => {
    expect(isRecord({ groups: [] })).toBe(true);
    expect(isRecord([])).toBe(true);
    for (const value of [null, undefined, 1, "x", true]) expect(isRecord(value)).toBe(false);
  });

  it("isThenable is true for a promise and any value with a callable then", () => {
    expect(isThenable(Promise.resolve(1))).toBe(true);
    // oxlint-disable-next-line unicorn/no-thenable
    expect(isThenable({ then: () => {} })).toBe(true);
    // oxlint-disable-next-line unicorn/no-thenable
    expect(isThenable(Object.assign(() => {}, { then: () => {} }))).toBe(true);
    // oxlint-disable-next-line unicorn/no-thenable
    for (const value of [null, undefined, 1, "x", true, {}, () => {}, { then: 1 }]) expect(isThenable(value)).toBe(false);
  });
});
