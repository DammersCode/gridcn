import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";
import { reportDetailHeight } from "./detail-state";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; n: number };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n", type: "number" }];
const rows: Row[] = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, n: i }));
const setup = (detailHeight: unknown, open = ["r1", "r5"]) =>
  createDataGridStore({ columns, defaultData: rows, getRowId: (r: Row) => r.id, detail: detailRows, renderDetail: () => null, detailHeight, defaultDetailExpanded: { mode: "collapsed", ids: open } } as unknown as InternalSyncProps);
const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("detailHeight auto", () => {
  it("uses the estimate until the row reports its height", () => {
    const store = setup("auto");
    expect(store.getState().rowGeometry.detailOf(1)).toBe(240);
  });

  it("takes the reported height and keeps it after a close and reopen", async () => {
    const store = setup("auto");
    reportDetailHeight(store, "r1", 133);
    await flush();
    expect(store.getState().rowGeometry.detailOf(1)).toBe(133);
    expect(store.getState().rowGeometry.detailOf(5)).toBe(240);
    store.getState().actions.toggleDetail("r1");
    store.getState().actions.toggleDetail("r1");
    expect(store.getState().rowGeometry.detailOf(1)).toBe(133);
  });

  it("applies several reports of one tick in one store write", async () => {
    const store = setup("auto");
    let writes = 0;
    store.subscribe(() => writes++);
    reportDetailHeight(store, "r1", 100);
    reportDetailHeight(store, "r5", 120);
    await flush();
    expect(writes).toBe(1);
    expect([store.getState().rowGeometry.detailOf(1), store.getState().rowGeometry.detailOf(5)]).toEqual([100, 120]);
  });

  it("ignores a zero height from a hidden row", async () => {
    const store = setup("auto");
    reportDetailHeight(store, "r1", 0);
    await flush();
    expect(store.getState().rowGeometry.detailOf(1)).toBe(240);
  });

  it("lets a function return auto for some rows only", async () => {
    const store = setup((_: Row, i: number) => (i === 1 ? "auto" : 90));
    reportDetailHeight(store, "r1", 150);
    reportDetailHeight(store, "r5", 150);
    await flush();
    expect([store.getState().rowGeometry.detailOf(1), store.getState().rowGeometry.detailOf(5)]).toEqual([150, 90]);
  });

  it("changes nothing when the same height is reported again", async () => {
    const store = setup("auto");
    reportDetailHeight(store, "r1", 150);
    await flush();
    let writes = 0;
    store.subscribe(() => writes++);
    reportDetailHeight(store, "r1", 150);
    await flush();
    expect(writes).toBe(0);
  });
});
