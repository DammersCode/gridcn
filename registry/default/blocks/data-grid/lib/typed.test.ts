import { describe, expect, it } from "vitest";
import { allSync, at, fieldOf, getOrThrow, invariant, isDefined, isRecord } from "./typed";

describe("invariant", () => {
  it("passes a truthy condition and throws the message on a falsy one", () => {
    expect(() => invariant(1, "x")).not.toThrow();
    expect(() => invariant(0, "broken")).toThrow("broken");
  });
});

describe("at", () => {
  it("returns the element in range, including an undefined element", () => {
    expect(at([1, 2], 1)).toBe(2);
    expect(at([undefined], 0)).toBeUndefined();
    expect(at(new Int32Array([7]), 0)).toBe(7);
  });

  it("reads a negative index from the end and throws out of range", () => {
    expect(() => at([1], 1)).toThrow(RangeError);
    expect(at([1, 2], -1)).toBe(2);
    expect(() => at([1], -2)).toThrow(RangeError);
  });
});

describe("getOrThrow", () => {
  it("returns a present value, including an undefined value", () => {
    expect(getOrThrow(new Map([["a", 1]]), "a")).toBe(1);
    expect(getOrThrow(new Map([["a", undefined]]), "a")).toBeUndefined();
  });

  it("throws for a missing key", () => {
    expect(() => getOrThrow(new Map<string, number>(), "a")).toThrow(RangeError);
  });
});

describe("fieldOf", () => {
  it("reads own and inherited keys like a property access", () => {
    expect(fieldOf({ a: 1 }, "a")).toBe(1);
    expect(fieldOf({}, "a")).toBeUndefined();
    expect(fieldOf([], "length")).toBe(0);
  });
});

describe("isRecord", () => {
  it("accepts plain and null-prototype objects only", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    for (const value of [null, undefined, [], "x", 1, () => {}]) expect(isRecord(value)).toBe(false);
  });
});

describe("isDefined", () => {
  it("rejects null and undefined, keeps falsy values", () => {
    expect([0, "", false, null, undefined].filter(isDefined)).toEqual([0, "", false]);
  });
});

describe("allSync", () => {
  it("is false when any item is a thenable", () => {
    expect(allSync([1, 2])).toBe(true);
    expect(allSync([1, Promise.resolve(2)])).toBe(false);
    // oxlint-disable-next-line unicorn/no-thenable -- a foreign thenable, like a query builder
    expect(allSync([1, { then: () => {} }])).toBe(false);
  });
});
