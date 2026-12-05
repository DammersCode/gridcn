import { describe, expect, expectTypeOf, it } from "vitest";
import { detailRows } from "../detail-rows";
import { treeData } from "../tree-data";
import type { DataGridDetailFeature, DataGridTreeFeature } from "./feature-slots";

describe("sealFeature", () => {
  it("types each feature as its opaque prop value and keeps the object", () => {
    expectTypeOf(treeData).toEqualTypeOf<DataGridTreeFeature>();
    expectTypeOf(detailRows).toEqualTypeOf<DataGridDetailFeature>();
    expectTypeOf(treeData).not.toExtend<DataGridDetailFeature>();
    expect(typeof Reflect.get(treeData, "Lead")).toBe("function");
  });
});
