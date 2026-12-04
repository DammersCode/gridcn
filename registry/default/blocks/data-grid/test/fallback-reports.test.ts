import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { textCellType } from "../cell-types/text";
import { exportText } from "../cell-types/display-text";
import { isColumnReadOnly } from "../store/compute";
import { createDataGridStore } from "../store/create-store";
import { aggregateText } from "../store/pivot-view";
import { textAccessorFor } from "../store/text-accessor";
import { treeRowText } from "../store/tree-label";
import type { AnyColumnDef, InternalSyncProps } from "../store/types";
import type { CellType } from "../types";

// A function of the app whose throw the grid replaces with a fallback reports its first throw to reportError.

const boom = new Error("boom");
const throwing = () => {
  throw boom;
};
const boomType = (): CellType => ({ ...textCellType, toText: () => throwing() }) as CellType;
const column = (extra: Partial<AnyColumnDef> = {}): AnyColumnDef => ({ id: "c", header: "C", accessorKey: "c", type: "boom", ...extra }) as AnyColumnDef;
const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

let reportError: ReturnType<typeof vi.fn>;
beforeEach(() => {
  reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
});
afterEach(() => vi.unstubAllGlobals());

describe.each<[string, () => string]>([
  ["the clipboard and export text", () => { const type = boomType(); exportText(type, "x"); return exportText(type, "y"); }],
  ["the quick-search text", () => { const accessor = textAccessorFor([column()], [{ c: "x" }, { c: "y" }], { boom: boomType() }); accessor.getSearchText!(0, "c"); return accessor.getSearchText!(1, "c"); }],
  ["the tree label", () => { const type = boomType(); treeRowText("x", column(), type, ""); return treeRowText("y", column(), type, ""); }],
  ["the group aggregate and pivot text", () => { const types = { boom: boomType() }; aggregateText(column(), "x", types, "en-US"); return aggregateText(column(), "y", types, "en-US"); }],
  [
    "the group label",
    () => {
      const store = createDataGridStore({ data: [{ id: "a", c: "y" }], columns: [column()], cellTypes: { boom: boomType() }, getRowId: (row: unknown) => (row as { id: string }).id, groupBy: ["c"] } as unknown as InternalSyncProps);
      return store.getState().groupLayout!.rows[0]!.label;
    },
  ],
])("a throwing toText in %s", (_name, run) => {
  it("shows the raw value and reports the first throw", async () => {
    expect(run()).toBe("y");
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});

describe("a throwing sortCompare", () => {
  it("sorts the pair by text and reports the first throw", async () => {
    const accessor = textAccessorFor([column({ type: undefined, sortCompare: throwing })], [{ c: "b" }, { c: "a" }]);
    const compare = accessor.compare!("c")!;
    expect(compare(0, 1)).toBeGreaterThan(0);
    expect(compare(1, 0)).toBeLessThan(0);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});

describe("a throwing readOnly of an inline column", () => {
  it("makes the cell read-only and reports once per grid and column", async () => {
    const grid = { dataWrite: {} };
    for (let i = 0; i < 2; i++) expect(isColumnReadOnly(column({ readOnly: () => throwing() }), {}, grid)).toBe(true);
    await flush();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});
