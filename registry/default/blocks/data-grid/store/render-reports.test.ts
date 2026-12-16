import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { detailRows } from "../detail-rows";
import { treeData } from "../tree-data";
import type { InternalSyncProps } from "./types";

type Row = { id: string; parent: string | null; team: string; qty: number };

const rows: Row[] = [{ id: "a", parent: null, team: "x", qty: 1 }, { id: "b", parent: "a", team: "y", qty: 2 }];
const team = { id: "team", header: "Team", accessorKey: "team", type: "text" };
const qty = { id: "qty", header: "Qty", accessorKey: "qty", type: "number" };
const boom = new Error("boom");
const throwing = () => {
  throw boom;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function stubReportError() {
  const reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  return reportError;
}

const build = (props: object) => createDataGridStore({ data: rows, columns: [team, qty], getRowId: (row: Row) => row.id, ...props } as unknown as InternalSyncProps);

describe("a hook that throws while the store builds, as in a render", () => {
  it.each([
    ["getRowHeight", { getRowHeight: throwing }],
    ["getParentId", { tree: treeData, getParentId: throwing }],
    ["a column aggregate", { defaultGroupBy: ["team"], columns: [team, { ...qty, aggregate: throwing }] }],
    ["hasDetail", { detail: detailRows, renderDetail: (): null => null, hasDetail: throwing, defaultDetailExpanded: { mode: "expanded" } }],
    ["detailHeight", { detail: detailRows, renderDetail: (): null => null, detailHeight: throwing, defaultDetailExpanded: { mode: "expanded" } }],
  ])("reaches reportError on a microtask for %s, never inside the build", async (_name, props) => {
    const reportError = stubReportError();
    build(props);
    expect(reportError).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("reports an aggregate that throws after a cell edit, once per grid", async () => {
    const reportError = stubReportError();
    let fail = false;
    const aggregate = (values: readonly unknown[]) => {
      if (fail) throw boom;
      return values.length;
    };
    const store = build({ defaultGroupBy: ["team"], columns: [team, { ...qty, aggregate }] });
    fail = true;
    store.getState().actions.updateCells([{ rowId: "a", columnId: "qty", value: 5 }], { source: "stream" });
    store.getState().actions.updateCells([{ rowId: "b", columnId: "qty", value: 6 }], { source: "stream" });
    await Promise.resolve();
    expect(store.getState().groupLayout!.rows.map((row) => row.aggregates["qty"])).toEqual([null, null]);
    expect(reportError.mock.calls).toEqual([[boom]]);
  });
});
