import { describe, expect, it } from "vitest";
import type { AnyColumnDef, CellPatch } from "./types";
import { resolveReorder, touchesViewInputs } from "./row-index";

describe("which patches can move a row in the view", () => {
  const patches: CellPatch[] = [{ rowId: "a", columnId: "price", value: 1 }];
  const plainColumns = [{ id: "name", header: "Name", accessorKey: "name" }, { id: "price", header: "Price", accessorKey: "price" }] as const satisfies readonly AnyColumnDef[];

  it("touchesViewInputs is false with no sort or filter", () => {
    expect(touchesViewInputs(plainColumns, patches, [], [])).toBe(false);
  });

  it("touchesViewInputs is true for a patched sort column", () => {
    expect(touchesViewInputs(plainColumns, patches, [{ columnId: "price", direction: "asc" }], [])).toBe(true);
  });

  it("touchesViewInputs is true for a patched filter column", () => {
    expect(touchesViewInputs(plainColumns, patches, [], [{ columnId: "price", operator: "contains", value: "1" }])).toBe(true);
  });

  it("touchesViewInputs is true for a patched column used only inside a group", () => {
    const tree = [{ join: "or" as const, filters: [{ columnId: "name", operator: "contains" as const, value: "a" }, { join: "and" as const, filters: [{ columnId: "price", operator: "gt" as const, value: "1" }] }] }];
    expect(touchesViewInputs(plainColumns, patches, [], tree)).toBe(true);
  });

  it("touchesViewInputs is false for a sort on another column", () => {
    expect(touchesViewInputs(plainColumns, patches, [{ columnId: "name", direction: "asc" }], [])).toBe(false);
  });

  it("resolveReorder downgrades defer to never when nothing view-relevant was touched", () => {
    expect(resolveReorder(undefined, plainColumns, patches, [{ columnId: "name", direction: "asc" }], [])).toBe("never");
    expect(resolveReorder("defer", plainColumns, patches, [{ columnId: "price", direction: "asc" }], [])).toBe("defer");
  });

  it("resolveReorder passes immediate and never through unchanged", () => {
    expect(resolveReorder("immediate", plainColumns, patches, [], [])).toBe("immediate");
    expect(resolveReorder("never", plainColumns, patches, [{ columnId: "price", direction: "asc" }], [])).toBe("never");
  });
});
