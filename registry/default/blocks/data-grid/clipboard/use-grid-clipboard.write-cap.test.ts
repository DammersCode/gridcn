import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import { parseClipboard } from "./parse-clipboard";
import { copyCells, pasteText } from "./use-grid-clipboard";
import { resolveCopyScope, serializeCopyScope } from "./copy-scope";

type Row = { id: string; v: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "v", header: "V", accessorKey: "v" }];
const rows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, v: `v${i}` }));

function grid(n: number, maxWriteCells?: number) {
  const store = createDataGridStore({ data: rows(n), columns, getRowId: (r: Row) => r.id, maxWriteCells } as InternalSyncProps);
  store.getState().actions.selectCellAt({ col: 0, row: 0 });
  store.getState().actions.extendToAt({ col: 0, row: n - 1 });
  return store;
}

describe("clipboard caps follow maxWriteCells", () => {
  it("copies up to maxWriteCells cells and announces clipboardTruncated", () => {
    const store = grid(20, 5);
    const s = store.getState();
    expect(copyCells(store, s, resolveCopyScope(s)!)).toHaveLength(5);
    expect(store.getState().liveAnnouncement?.kind).toBe("clipboardTruncated");
  });

  it("copies every row when maxWriteCells is Infinity", () => {
    const store = grid(250_000, Infinity);
    const s = store.getState();
    expect(serializeCopyScope(s, resolveCopyScope(s)!)).toHaveLength(250_000);
    expect(store.getState().liveAnnouncement).toBeNull();
  });

  it("pastes the first maxWriteCells cells and announces clipboardTruncated", () => {
    const store = grid(20, 5);
    pasteText(store.getState(), store.getState().actions, "x", undefined, store);
    const data = store.getState().data as Row[];
    expect(data.filter((r) => r.v === "x")).toHaveLength(5);
    expect(store.getState().liveAnnouncement?.kind).toBe("clipboardTruncated");
  });

  it("announces tooManyCells when pasted plain text is over its character ceiling", () => {
    const store = grid(2, 1);
    expect(pasteText(store.getState(), store.getState().actions, "x".repeat(1024 * 1024 + 1), undefined, store)).toBe(false);
    expect((store.getState().data as Row[]).map((r) => r.v)).toEqual(["v0", "v1"]);
    expect(store.getState().liveAnnouncement?.kind).toBe("tooManyCells");
  });

  it("pastes a block larger than the default cap when maxWriteCells is Infinity", () => {
    const store = grid(1, Infinity);
    const text = Array.from({ length: 250_000 }, (_, i) => `p${i}`).join("\n");
    pasteText(store.getState(), store.getState().actions, text, undefined, store);
    expect(store.getState().data).toHaveLength(1);
    expect(store.getState().liveAnnouncement).toBeNull();
  });

  it("announces nothing when a copy is not cut, even at maxWriteCells 0", () => {
    const store = createDataGridStore({ data: rows(1), columns, getRowId: (r: Row) => r.id, maxWriteCells: 0 } as InternalSyncProps);
    store.getState().actions.selectCellAt({ col: 0, row: 0 });
    const s = store.getState();
    expect(copyCells(store, s, resolveCopyScope(s)!)).toHaveLength(1);
    expect(store.getState().liveAnnouncement).toBeNull();
  });

  it("announces nothing when processPaste vetoes the cut paste", () => {
    const store = createDataGridStore({ data: rows(20), columns, getRowId: (r: Row) => r.id, maxWriteCells: 5, processPaste: () => false } as InternalSyncProps);
    store.getState().actions.selectCellAt({ col: 0, row: 0 });
    store.getState().actions.extendToAt({ col: 0, row: 19 });
    pasteText(store.getState(), store.getState().actions, "x", undefined, store);
    expect(store.getState().liveAnnouncement).toBeNull();
  });
});

describe("parse ceilings stay finite when the cell cap is lifted", () => {
  it("skips HTML above 16,000,000 characters and refuses text above 51,200,000", () => {
    const html = `<table><tr><td>${"a".repeat(16_000_001)}</td></tr></table>`;
    expect(parseClipboard({ html, text: "plain" }, Infinity)).toEqual([["plain"]]);
    expect(parseClipboard({ text: "a".repeat(51_200_001) }, Infinity)).toEqual([]);
  });
});
