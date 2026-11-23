import { describe, expect, it, vi } from "vitest";
import type { DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { createGroupStore, evictBlock, landRows, listFor, type GroupStore } from "./group-lists";
import { childHint, clearOpenFailures, closeFailedParent, layoutTreeView, MAX_PARENT_ID_LENGTH, MAX_TREE_DEPTH, reopenFailedParents, treeListFor, treeSaveLists, type TreeLayoutOptions } from "./tree-lists";

type Row = { id: string; kids?: number; parent?: string | null };

const storeOf = (): GroupStore<Row> => createGroupStore<Row>([], 10, false, { idOf: (row) => row.id });
const land = (store: GroupStore<Row>, parentId: string | null, rows: Row[], count = rows.length) => landRows(store, parentId === null ? listFor(store, [], null) : treeListFor(store, parentId), 0, rows, count, 1, () => false);
const options = (overrides: Partial<TreeLayoutOptions<Row>> = {}): TreeLayoutOptions<Row> => ({ isOpen: () => true, statusOf: () => undefined, hasChildren: (row) => row.kids, openAll: false, warn: vi.fn(), ...overrides });
const ids = (store: GroupStore<Row>, overrides?: Partial<TreeLayoutOptions<Row>>) => layoutTreeView(store, options(overrides)).data.map((row) => row?.id);

describe("tree lists", () => {
  it("keys the roots as the top list and each child list by its parent id", () => {
    const store = storeOf();
    expect(listFor(store, [], null).id).toBe("");
    const list = treeListFor(store, "a");
    expect(list).toMatchObject({ id: "tree:a", parentId: "a", kind: "rows", count: null, path: [] });
    expect(treeListFor(store, "a")).toBe(list);
  });

  it("reads hasChildren: true is one placeholder, a number is that many, anything else is a leaf", () => {
    expect([true, false, undefined, 3, 2.7, -1, Number.NaN, "2"].map(childHint)).toEqual([1, 0, 0, 3, 2, 0, 0, 0]);
  });

  it("lays out placeholders for an open parent before its list lands, sized by the hint", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 2 }, { id: "b" }]);
    const laid = layoutTreeView(store, options());
    expect(laid.data.map((row) => row?.id)).toEqual(["a", undefined, undefined, "b"]);
    expect(laid.holes).toBe(2);
    expect(laid.owners.map((list) => list.id)).toEqual(["", "tree:a", "tree:a", ""]);
    expect([...laid.tree.level]).toEqual([1, 2, 2, 1]);
  });

  it("turns a parent whose list landed empty into a leaf", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 2 }]);
    land(store, "a", []);
    const laid = layoutTreeView(store, options());
    expect(laid.data.map((row) => row?.id)).toEqual(["a"]);
    expect(laid.tree.expandable[0]).toBe(0);
  });

  it("refuses a row that is already on the path of its list, with one warning", () => {
    const store = storeOf();
    const warn = vi.fn();
    land(store, null, [{ id: "a", kids: 1 }]);
    land(store, "a", [{ id: "b", kids: 1 }]);
    land(store, "b", [{ id: "a", kids: 1 }, { id: "c" }]);
    expect(ids(store, { warn })).toEqual(["a", "b", "c"]);
    expect(warn.mock.calls.filter(([kind]) => kind === "tree-cycle")).toHaveLength(1);
  });

  it("lays a deep chain out without recursion and stops opening at the depth cap", () => {
    const store = storeOf();
    const warn = vi.fn();
    const depth = MAX_TREE_DEPTH + 10;
    land(store, null, [{ id: "n0", kids: 1 }]);
    for (let level = 0; level < depth; level++) land(store, `n${level}`, [{ id: `n${level + 1}`, kids: 1 }]);
    const laid = layoutTreeView(store, options({ warn }));
    expect(laid.data).toHaveLength(MAX_TREE_DEPTH);
    expect(laid.tree.level[MAX_TREE_DEPTH - 1]).toBe(MAX_TREE_DEPTH);
    expect(laid.tree.expandable[MAX_TREE_DEPTH - 1]).toBe(0);
    expect(warn).toHaveBeenCalledWith("tree-depth", expect.any(String));
  });

  it("shows a row with an over-long id as a leaf", () => {
    const store = storeOf();
    const warn = vi.fn();
    land(store, null, [{ id: "x".repeat(MAX_PARENT_ID_LENGTH + 1), kids: 2 }]);
    expect(layoutTreeView(store, options({ warn })).tree.expandable[0]).toBe(0);
    expect(warn).toHaveBeenCalledWith("tree-id-length", expect.any(String));
  });

  it("opens every parent while openAll is set and leaves a failed list's parent closed", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 1 }, { id: "b", kids: 1 }]);
    const laid = layoutTreeView(store, options({ isOpen: () => false, openAll: true, statusOf: (id) => (id === "tree:b" ? "failed" : undefined) }));
    expect(laid.data.map((row) => row?.id)).toEqual(["a", undefined, "b"]);
    expect([...laid.tree.expanded]).toEqual([1, 0, 0]);
    expect(laid.tree.status).toEqual([undefined, undefined, "failed"]);
  });

  it("treats a throwing hasChildren as a leaf", () => {
    const store = storeOf();
    const warn = vi.fn();
    land(store, null, [{ id: "a" }]);
    const laid = layoutTreeView(store, options({ warn, hasChildren: () => { throw new Error("boom"); } }));
    expect(laid.tree.expandable[0]).toBe(0);
    expect(warn).toHaveBeenCalledWith("has-children", expect.stringContaining("boom"));
  });

  it("keeps a row with a child list when its block is evicted, and drops the others", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 1 }, { id: "b", kids: 1 }]);
    land(store, "a", [{ id: "a1" }]);
    evictBlock(store, listFor(store, [], null), 0);
    expect(ids(store)).toEqual(["a", "a1", undefined]);
  });

  it("reloads the lists of both parents and their holders for a write that names another parent", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 1 }, { id: "b", kids: 1 }]);
    land(store, "a", [{ id: "a1" }]);
    const index = new Map([["a", { list: listFor(store, [], null) }], ["b", { list: listFor(store, [], null) }], ["a1", { list: treeListFor(store, "a") }]]);
    const change = (rowId: string, parent: string | null): DataChange<Row> => ({ source: "edit", ops: [{ type: "update", rowId, row: { id: rowId, parent }, cells: [{ columnId: "parent" }] }] }) as never;
    const parentOf = (row: Row) => row.parent ?? null;
    expect(treeSaveLists([change("a1", "a")], index, parentOf)).toEqual(new Set(["tree:a"]));
    expect(treeSaveLists([change("a1", "b")], index, parentOf)).toEqual(new Set(["tree:a", "tree:b", ""]));
    expect(treeSaveLists([change("zz", "b")], index, parentOf)).toBe("all");
  });

  it("closes a failed parent, opens it again on retry, and clears the failure of an open parent", () => {
    const failed = new Map([["tree:a|0", { listId: "tree:a" }], ["|0", { listId: "" }]]);
    expect(closeFailedParent({ mode: "collapsed", ids: ["a", "b"] }, "tree:a")).toEqual({ mode: "collapsed", ids: ["b"] });
    expect(closeFailedParent({ mode: "collapsed", ids: ["b"] }, "tree:a")).toBeNull();
    expect(reopenFailedParents({ mode: "collapsed", ids: ["b"] }, failed)).toEqual({ mode: "collapsed", ids: ["b", "a"] });
    clearOpenFailures(failed, (id) => id === "a");
    expect([...failed.keys()]).toEqual(["|0"]);
  });
});
