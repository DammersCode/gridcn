import { describe, expect, it } from "vitest";
import { isRecord } from "./typed";

describe("data-grid-server-query-supabase typed helpers", () => {
  it("isRecord is true only for non-null objects", () => {
    expect(isRecord({ data: [] })).toBe(true);
    expect(isRecord([])).toBe(true);
    expect(isRecord(new Date(0))).toBe(true);
    for (const value of [null, undefined, 1, "x", true, 1n]) expect(isRecord(value)).toBe(false);
  });
});
