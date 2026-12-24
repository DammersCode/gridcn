import { describe, expect, it, vi } from "vitest";
import type { DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { createGroupStore, evictBlock, landRows, listFor, type TreeStore } from "./group-lists";
import { checkTreeShift, childHint, clearOpenFailures, dropClosedEmptyLists, closeFailedParent, layoutTreeView, MAX_PARENT_ID_LENGTH, MAX_TREE_DEPTH, reopenFailedParents, treeListFor, treeSaveLists, type TreeLayoutOptions } from "./tree-lists";

type Row = { id: string; kids?: number; parent?: string | null };

const storeOf = (): TreeStore<Row> => createGroupStore<Row>([], 10, false, { idOf: (row) => row.id, isOpen: () => true });
const land = (store: TreeStore<Row>, parentId: string | null, rows: Row[], count = rows.length) => landRows(store, parentId === null ? listFor(store, [], null) : treeListFor(store, parentId), 0, rows, count, 1, () => false);
const options = (overrides: Partial<TreeLayoutOptions<Row>> = {}): TreeLayoutOptions<Row> => ({ isOpen: () => true, statusOf: () => undefined, hasChildren: (row) => row.kids, openAll: false, warn: vi.fn(), ...overrides });
const ids = (store: TreeStore<Row>, overrides?: Partial<TreeLayoutOptions<Row>>) => layoutTreeView(store, options(overrides)).data.map((row) => row?.id);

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
    const laid = layoutTreeView(store, options({ warn }));
    expect(laid.data.map((row) => row?.id)).toEqual(["a", "b", "c"]);
    expect([laid.tree.posInSet[2], laid.tree.setSize[2]]).toEqual([1, 1]);
    expect(warn.mock.calls.filter(([kind]) => kind === "tree-cycle")).toHaveLength(1);
  });

  it("leaves a row shown under an earlier parent out of the set size of a later one", () => {
    const store = storeOf();
    land(store, null, [{ id: "A", kids: 2 }, { id: "B", kids: 3 }]);
    land(store, "A", [{ id: "X" }, { id: "a1" }]);
    land(store, "B", [{ id: "X" }, { id: "b1" }, { id: "b2" }]);
    const laid = layoutTreeView(store, options());
    expect(laid.data.map((row) => row?.id)).toEqual(["A", "X", "a1", "B", "b1", "b2"]);
    expect([4, 5].map((row) => [laid.tree.posInSet[row], laid.tree.setSize[row]])).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it("leaves the refused rows of the top list out of its set size", () => {
    const store = storeOf();
    land(store, null, [{ id: "a" }, { id: "a" }, { id: "a" }]);
    const laid = layoutTreeView(store, options());
    expect(laid.data.map((row) => row?.id)).toEqual(["a"]);
    expect([laid.tree.posInSet[0], laid.tree.setSize[0]]).toEqual([1, 1]);
  });

  it("leaves a sibling that an earlier sibling's subtree shows out of the set size", () => {
    const store = storeOf();
    land(store, null, [{ id: "P", kids: 2 }]);
    land(store, "P", [{ id: "c1", kids: 1 }, { id: "c2" }]);
    land(store, "c1", [{ id: "c2" }]);
    const laid = layoutTreeView(store, options());
    expect(laid.data.map((row) => row?.id)).toEqual(["P", "c1", "c2"]);
    expect([...laid.tree.setSize]).toEqual([1, 1, 1]);
  });

  it("warns once with the fix when hasChildren answers with a promise, and shows the row as a leaf", () => {
    const store = storeOf();
    const warn = vi.fn();
    land(store, null, [{ id: "a" }]);
    const laid = layoutTreeView(store, options({ warn, hasChildren: () => Promise.resolve(true) }));
    expect(laid.tree.expandable[0]).toBe(0);
    expect(warn).toHaveBeenCalledWith("has-children-promise", expect.stringContaining("Return a boolean or a count synchronously"));
  });

  it("counts the children of a parent: the landed count, the hasChildren number, or -1 for true", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 2 }, { id: "b", kids: 3 }, { id: "c" }]);
    land(store, "a", [{ id: "a1" }, { id: "a2" }, { id: "a3" }]);
    const hasChildren = (row: Row) => (row.id === "c" ? true : row.kids);
    const laid = layoutTreeView(store, options({ hasChildren, isOpen: () => false }));
    expect([...laid.tree.childCount]).toEqual([3, 3, -1]);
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
    expect(warn).toHaveBeenCalledWith("tree-depth", expect.stringContaining("Keep the tree at 256 levels or fewer"));
  });

  it("shows a row with an over-long id as a leaf", () => {
    const store = storeOf();
    const warn = vi.fn();
    land(store, null, [{ id: "x".repeat(MAX_PARENT_ID_LENGTH + 1), kids: 2 }]);
    expect(layoutTreeView(store, options({ warn })).tree.expandable[0]).toBe(0);
    expect(warn).toHaveBeenCalledWith("tree-id-length", expect.stringContaining("Keep the row ids of parents at 1024 characters or fewer"));
  });

  it("opens every parent while openAll is set and leaves a failed list's parent closed", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 1 }, { id: "b", kids: 1 }]);
    const laid = layoutTreeView(store, options({ isOpen: () => false, openAll: true, statusOf: (id) => (id === "tree:b" ? "failed" : undefined) }));
    expect(laid.data.map((row) => row?.id)).toEqual(["a", undefined, "b"]);
    expect([...laid.tree.expanded]).toEqual([1, 0, 0]);
    expect(laid.tree.status).toEqual([undefined, undefined, "failed"]);
  });

  it("treats a throwing hasChildren as a leaf and reports the first throw of the hook", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const store = storeOf();
    const warn = vi.fn();
    const boom = new Error("boom");
    land(store, null, [{ id: "a" }, { id: "b" }]);
    const laid = layoutTreeView(store, options({ warn, hasChildren: () => { throw boom; } }));
    layoutTreeView(store, options({ warn, hasChildren: () => { throw boom; } }));
    expect([...laid.tree.expandable]).toEqual([0, 0]);
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
    vi.unstubAllGlobals();
  });

  it("keeps a row with a child list when its block is evicted, and drops the others", () => {
    const store = storeOf();
    land(store, null, [{ id: "a", kids: 1 }, { id: "b", kids: 1 }]);
    land(store, "a", [{ id: "a1" }]);
    evictBlock(store, listFor(store, [], null), 0);
    expect(ids(store)).toEqual(["a", "a1", undefined]);
  });

  it("unpins a closed parent on eviction and drops its list once the list's last block goes", () => {
    const open = new Set(["a"]);
    const store = createGroupStore<Row>([], 10, false, { idOf: (row) => row.id, isOpen: (id) => open.has(id) });
    land(store, null, [{ id: "a", kids: 1 }, { id: "b", kids: 1 }]);
    land(store, "a", [{ id: "a1" }]);
    land(store, "b", [{ id: "b1" }]);
    evictBlock(store, treeListFor(store, "b"), 0);
    expect(store.lists.has("tree:b")).toBe(false);
    open.delete("a");
    evictBlock(store, listFor(store, [], null), 0);
    expect(listFor(store, [], null).entries[0]).toBeUndefined();
    evictBlock(store, treeListFor(store, "a"), 0);
    expect(store.lists.has("tree:a")).toBe(false);
  });

  it("drops the never-loaded list of a closed parent unless a request for it is in flight", () => {
    const open = new Set(["a"]);
    const store = createGroupStore<Row>([], 10, false, { idOf: (row) => row.id, isOpen: (id) => open.has(id) });
    for (const id of ["a", "b", "c"]) treeListFor(store, id);
    land(store, "c", [{ id: "c1" }]);
    dropClosedEmptyLists(store, (listId) => listId === "tree:b");
    expect([...store.lists.keys()].sort()).toEqual(["tree:a", "tree:b", "tree:c"]);
    dropClosedEmptyLists(store, () => false);
    expect([...store.lists.keys()].sort()).toEqual(["tree:a", "tree:c"]);
  });

  it("clears an open parent kept from an evicted block when its id lands at another offset", () => {
    const store = createGroupStore<Row>([], 2, false, { idOf: (row) => row.id, isOpen: () => true });
    const top = listFor(store, [], null);
    landRows(store, top, 0, [{ id: "a" }, { id: "p", kids: 1 }], 4, 1, () => false);
    land(store, "p", [{ id: "p1" }]);
    evictBlock(store, top, 0);
    expect(top.entries[1]).toEqual({ id: "p", kids: 1 });
    const moved = [{ id: "b" }, { id: "p", kids: 1 }];
    expect(checkTreeShift(store, top, 1, moved)).toBe("ok");
    landRows(store, top, 1, moved, 4, 2, () => false);
    expect(ids(store).filter((id) => id === "p")).toHaveLength(1);
    expect(ids(store).filter((id) => id === "p1")).toHaveLength(1);
  });

  it("drops the other blocks of a list when a row lands at another offset, and fails on a second shift", () => {
    const store = createGroupStore<Row>([], 2, false, { idOf: (row) => row.id, isOpen: () => true });
    const top = listFor(store, [], null);
    landRows(store, top, 0, [{ id: "a" }, { id: "b" }], 4, 1, () => false);
    const shifted = [{ id: "b" }, { id: "c" }];
    expect(checkTreeShift(store, top, 1, shifted)).toBe("ok");
    expect([...top.blocks.keys()]).toEqual([]);
    landRows(store, top, 1, shifted, 4, 2, () => false);
    landRows(store, top, 0, [{ id: "x" }, { id: "a" }], 4, 3, () => false);
    expect(top.entries.map((row) => (row)?.id)).toEqual(["x", "a", "b", "c"]);
    expect(checkTreeShift(store, top, 0, [{ id: "c" }, { id: "x" }])).toBe("failed");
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

describe("a tree answer longer than a block", () => {
  it("is no shift while each row keeps its offset in the next block", () => {
    const store = createGroupStore<{ id: string }>([], 2, false, { idOf: (row) => row.id, isOpen: () => false });
    const top = listFor(store, [], null);
    const rows = ["a", "b", "c", "d"].map((id) => ({ id }));
    landRows(store, top, 0, rows.slice(0, 2), 4, 1, () => false);
    landRows(store, top, 1, rows.slice(2), 4, 2, () => false);
    expect(checkTreeShift(store, top, 0, rows)).toBe("ok");
    expect(top.conflicts).toBe(0);
    expect(checkTreeShift(store, top, 0, [...rows].reverse())).toBe("ok");
    expect(top.conflicts).toBe(1);
  });
});
