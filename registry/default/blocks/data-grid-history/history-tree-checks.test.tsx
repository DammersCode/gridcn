import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridClipboard } from "@/registry/default/blocks/data-grid/clipboard/use-data-grid-clipboard";
import { useDataGridStoreApi, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Row = { id: string; parent: string | null; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
// p > c1, c2 (closed); q
const initialRows: Row[] = [
  { id: "p", parent: null, name: "Parent" },
  { id: "c1", parent: "p", name: "One" },
  { id: "c2", parent: "p", name: "Two" },
  { id: "q", parent: null, name: "Other" },
];

function setup() {
  let data: readonly Row[] = initialRows;
  let history: UseDataGridHistoryResult<Row> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;
  let clipboard: ReturnType<typeof useDataGridClipboard> | null = null;
  function Capture() {
    store = useDataGridStoreApi();
    clipboard = useDataGridClipboard();
    return null;
  }
  function Harness() {
    const h = useDataGridHistory<Row>();
    history = h;
    return (
      <DataGridProvider data={data} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} checkSubtree plugins={[h.plugin]} onDataChange={(next) => { data = next; }}>
        <DataGridRoot>
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  const view = render(<Harness />);
  const rerender = () => act(() => view.rerender(<Harness />));
  return { store: () => store!, history: () => history!, clipboard: () => clipboard!, names: () => data.map((row) => row.name), rerender };
}

describe("checkSubtree clear and cut with history", () => {
  it("clear contents of a checked closed parent clears the subtree and undo restores it", () => {
    const t = setup();
    act(() => t.store().getState().actions.setRowChecked("p", true));
    act(() => t.store().getState().actions.deleteSelection());
    t.rerender();
    expect(t.names()).toEqual(["", "", "", "Other"]);
    act(() => t.history().undo());
    t.rerender();
    expect(t.names()).toEqual(["Parent", "One", "Two", "Other"]);
  });

  it("cut refuses while a checked server tree row has unloaded descendants", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal("ClipboardItem", class {} as unknown as typeof ClipboardItem);
    const t = setup();
    act(() => t.store().getState().actions.setRowChecked("p", true));
    // a server tree reports count null while a checked row has unloaded descendants
    act(() => t.store().setState((s) => ({ treeChecks: { ...s.treeChecks!, count: null } })));
    expect(await act(async () => t.clipboard().cut())).toBe("refused");
    expect(write).not.toHaveBeenCalled();
    expect(t.names()).toEqual(["Parent", "One", "Two", "Other"]);
    expect(t.store().getState().liveAnnouncement?.kind).toBe("checkedRowsUnloaded");
  });
});
