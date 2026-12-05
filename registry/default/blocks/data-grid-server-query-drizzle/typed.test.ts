import { describe, expect, it } from "vitest";
import { getOrThrow } from "./typed";

describe("data-grid-server-query-drizzle typed helpers", () => {
  it("getOrThrow returns a present value and throws on a missing key", () => {
    const map = new Map([["a", 1], ["z", 0]]);
    expect(getOrThrow(map, "a")).toBe(1);
    expect(getOrThrow(map, "z")).toBe(0);
    expect(() => getOrThrow(map, "b")).toThrow(RangeError);
  });
});
