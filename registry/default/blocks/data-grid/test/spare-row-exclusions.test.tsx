import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, GridAction } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from "../store";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { resolveCopyScope, serializeCopyScope } from "../clipboard/copy-scope";
import { buildExportHeaders, buildExportRows, exportRowPlan } from "@/registry/default/blocks/data-grid-io/export-grid";
import { DataGridRoot } from "../root";
import { DataGridHeader } from "../header";
import { planReplace } from "@/registry/default/blocks/data-grid-find-replace/plan-replace";
import { computeSelectionStats } from "@/registry/default/blocks/data-grid-status-bar/compute-selection-stats";

type Row = { id: string; name: string; n: number };
const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
];
const rows: Row[] = [
  { id: "r0", name: "a", n: 1 },
  { id: "r1", name: "b", n: 2 },
  { id: "r2", name: "c", n: 3 },
];

/** A grid with the spare row shown and its draft (name "draft", n 9) open in an edit. */
function mountWithDraft(): StoreApi<DataGridStoreState> {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(r: Row) => r.id} spareRow createRow={() => ({ id: "draft", name: "draft", n: 9 })}>
      <Probe />
    </DataGridProvider>,
  );
  const store = api!;
  act(() => store.getState().actions.startEditingAt({ row: 3, col: 0 }, "x"));
  expect(store.getState().spareDraft?.rowId).toBe("draft");
  return store;
}

const press = (store: StoreApi<DataGridStoreState>, action: GridAction) =>
  act(() => dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));

const copied = (s: DataGridStoreState) => serializeCopyScope(s, resolveCopyScope(s)!);

describe("what leaves the spare row out", () => {
  it("export and print rows: the view, all rows, and a selection on the spare row hold no draft", () => {
    const s = mountWithDraft().getState();
    // CSV, XLSX and print all build from these rows
    expect(buildExportRows(s, "view")).toEqual([["a", "1"], ["b", "2"], ["c", "3"]]);
    expect(buildExportRows(s, "all")).toHaveLength(3);
    expect(exportRowPlan(s, "selection").rows).toEqual([]);
  });

  it("find and replace never matches the draft", () => {
    const s = mountWithDraft().getState();
    expect(planReplace(s, "draft", "y").patches).toEqual([]);
  });

  it("the status bar counts no cell of the spare row", () => {
    const s = mountWithDraft().getState();
    const stats = computeSelectionStats({
      rects: [{ x: 0, y: 2, width: 2, height: 2 }],
      rowCount: s.viewIndex.length,
      colCount: 2,
      valueAt: (row, col) => (s.data[s.viewIndex[row]!] as Row | undefined)?.[col === 0 ? "name" : "n"],
      isEmptyAt: () => false,
      columnIdAt: (col) => columns[col]!.id,
    });
    expect(stats.count).toBe(2);
  });

  it("a column copy holds the data rows only", () => {
    const store = mountWithDraft();
    act(() => store.getState().actions.cancelEditing());
    act(() => store.getState().actions.selectColumnAt(0));
    expect(copied(store.getState())).toEqual([["a"], ["b"], ["c"]]);
  });

  it("a range from the last row into the spare row copies the data row only", () => {
    const store = mountWithDraft();
    act(() => store.getState().actions.cancelEditing());
    act(() => store.getState().actions.selectCellAt({ row: 2, col: 0 }));
    press(store, "extendDown");
    expect(copied(store.getState())).toEqual([["c"]]);
  });

  it("a copy on the spare row copies nothing", () => {
    const store = mountWithDraft();
    act(() => store.getState().actions.cancelEditing());
    act(() => store.getState().actions.selectCellAt({ row: 3, col: 1 }));
    expect(resolveCopyScope(store.getState())).toBeNull();
  });
});

describe("what leaves the header end track out", () => {
  it("export headers and rows, select all and its copy hold only the data columns", () => {
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    render(
      <DataGridProvider columns={columns} defaultData={rows} getRowId={(r: Row) => r.id} columnActions={{ insert() {} }}>
        <DataGridRoot aria-label="Header end" renderHeaderEnd={({ label }) => <button type="button">{label}</button>}>
          <DataGridHeader />
          <Probe />
        </DataGridRoot>
      </DataGridProvider>,
    );
    expect(document.querySelector("[data-grid-header-end]")).toBeTruthy();
    const store = api!;
    expect(buildExportHeaders(store.getState())).toEqual(["Name", "N"]);
    expect(buildExportRows(store.getState(), "all")[0]).toEqual(["a", "1"]);
    press(store, "selectAll");
    expect(store.getState().selection.current?.range.width).toBe(2);
    expect(copied(store.getState())).toEqual([["a", "1"], ["b", "2"], ["c", "3"]]);
  });
});
