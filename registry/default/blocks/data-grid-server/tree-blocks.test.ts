import { afterEach, describe, expect, it, vi } from "vitest";
import { createGroupStore, listFor } from "./group-lists";
import { landTreeBlock } from "./tree-blocks";

type Row = { id: string };

afterEach(() => vi.unstubAllGlobals());

describe("landTreeBlock", () => {
  it("lands the rows when getParentId throws, and reports the first throw of the hook", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("boom");
    const store = createGroupStore<Row>([], 10, false, { idOf: (row) => row.id, isOpen: () => true });
    const list = listFor(store, [], null);
    const warn = vi.fn();
    const answer = { block: 0, rows: [{ id: "a" }, { id: "b" }], start: 0, total: 2, stamp: 1, keep: () => false, warn, getParentId: () => { throw boom; } };
    expect(() => landTreeBlock(store, list, answer)).not.toThrow();
    landTreeBlock(store, list, { ...answer, stamp: 2 });
    await Promise.resolve();
    expect(store.leafCount).toBe(2);
    expect(warn).not.toHaveBeenCalled();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});
