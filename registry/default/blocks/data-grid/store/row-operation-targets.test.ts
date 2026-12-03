import { describe, expect, it } from "vitest";
import { CompactSelection } from "../selection/compact-selection";
import { emptySelection, pushRange, selectCell } from "../selection";
import { rowOperationTargets } from "./row-operation-targets";
import type { TreeChecks } from "./checked-rows";

const base = { checkedRowsLifetime: "across-filters" as const, hiddenCheckedRowIds: new Set<string>(), allMatching: false };

describe("rowOperationTargets", () => {
  it("falls back to the given row without a selection", () => {
    expect(rowOperationTargets({ ...base, selection: emptySelection() }, 4)).toEqual({ rows: [4] });
    expect(rowOperationTargets({ ...base, selection: emptySelection() }, null)).toEqual({ rows: [] });
  });

  it("prefers the checked rows over cell ranges", () => {
    const selection = { ...selectCell({ col: 0, row: 7 }), rows: CompactSelection.fromSingleSelection(2) };
    expect(rowOperationTargets({ ...base, selection }, 7)).toEqual({ rows: [2] });
  });

  it("covers every row of a multi-range selection", () => {
    const selection = pushRange(selectCell({ col: 0, row: 1 }), { col: 0, row: 5 });
    expect(rowOperationTargets({ ...base, selection }, 1).rows).toEqual([1, 5]);
  });

  it("gives no rows and a reason when only hidden rows are checked", () => {
    expect(rowOperationTargets({ ...base, selection: emptySelection(), hiddenCheckedRowIds: new Set(["x"]) }, 0)).toEqual({ rows: [], rowIds: [], reason: "hidden-rows-only" });
  });

  it("gives no rows and a reason in all matching mode (server-held rows)", () => {
    expect(rowOperationTargets({ ...base, selection: emptySelection(), allMatching: true }, 0)).toEqual({ rows: [], rowIds: [], reason: "all-matching" });
  });

  it("ignores remembered rows when the checked rows do not outlive a click", () => {
    expect(rowOperationTargets({ ...base, checkedRowsLifetime: "until-click", selection: emptySelection(), allMatching: true }, 3)).toEqual({ rows: [3] });
  });
});

describe("rowOperationTargets under checkSubtree", () => {
  const rule = (checkedIds: string[], remembered: string[] = []) => ({ checked: checkedIds.map((_, i) => i), checkedIds, remembered }) as unknown as TreeChecks;

  it("rowIds of a checked closed parent hold its subtree; rows hold its view row", () => {
    const selection = { ...emptySelection(), rows: CompactSelection.fromSingleSelection(0) };
    expect(rowOperationTargets({ ...base, selection, treeChecks: rule(["a", "a1", "a2"]) }, 3)).toEqual({ rows: [0], rowIds: ["a", "a1", "a2"] });
  });

  it("with only a checked child under a closed mixed parent, rowOperationTargets returns the child and not the fallback row", () => {
    expect(rowOperationTargets({ ...base, selection: emptySelection(), treeChecks: rule(["b1"]) }, 3)).toEqual({ rows: [], rowIds: ["b1"] });
  });
});

describe("rowOperationTargets rowIds", () => {
  it("leaves rowIds out when the source passes only the four selection fields, so a caller acts on rows", () => {
    expect(rowOperationTargets({ ...base, selection: emptySelection() }, 1)).toEqual({ rows: [1] });
  });

  it("gives the ids of rows when the source passes data, viewIndex, and getRowId", () => {
    const data = [{ id: "x" }, { id: "y" }];
    expect(rowOperationTargets({ ...base, selection: emptySelection(), data, viewIndex: [1, 0], getRowId: (row) => (row as { id: string }).id }, 0)).toEqual({ rows: [0], rowIds: ["y"] });
  });
});
