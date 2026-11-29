import { describe, expect, it } from "vitest";
import { detailCellId } from "./detail-cell-meta";

describe("detailCellId", () => {
  it("encodes a row id with a lone surrogate instead of throwing", () => {
    expect(() => detailCellId("g", "\uD800")).not.toThrow();
    expect(detailCellId("g", "\uD800")).not.toBe(detailCellId("g", "\uDC00"));
  });
  it("keeps the plain encoding for a normal id", () => {
    expect(detailCellId("g", "a b/1")).toBe("g-detail-a%20b%2F1");
  });
});
