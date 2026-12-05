import { describe, expect, it } from "vitest";
import { isRecord } from "../typed";

describe("data-grid-pinned-rows typed helpers", () => {
  it("isRecord is true only for non-null objects", () => {
    expect(isRecord({ id: "a" })).toBe(true);
    expect(isRecord([])).toBe(true);
    for (const value of [null, undefined, 1, "x", true]) expect(isRecord(value)).toBe(false);
  });
});
