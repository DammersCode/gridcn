import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import type { StoreApi } from "zustand/vanilla";
import { DataGridBody, DataGridProvider, DataGridRoot, defineColumns } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import { useDataGridRawStore, type DataGridStoreState } from "../store";
import { treeData } from "../tree-data";
import "@/app/global.css";

type Row = { id: string; parent: string | null; name: string };
const rows: Row[] = [
  { id: "p", parent: null, name: "Parent" },
  { id: "c1", parent: "p", name: "One" },
  { id: "c2", parent: "p", name: "Two" },
  { id: "q", parent: null, name: "Other" },
];
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 150 }] as const);

// Firefox ignores clipboardData on an untrusted event, so a synthetic cut carries no text there.
const probe = new DataTransfer();
const syntheticClipboard = new ClipboardEvent("cut", { clipboardData: probe }).clipboardData === probe;

async function renderTree() {
  let store!: StoreApi<DataGridStoreState>;
  function Capture() {
    store = useDataGridRawStore();
    return null;
  }
  await render(
    <main style={{ height: 300 }}>
      <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} checkSubtree readOnly rowMarkers="checkbox" checkedRowsLifetime="until-cleared">
        <DataGridRoot aria-label="Tasks">
          <DataGridBody />
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    </main>,
  );
  await expect.poll(() => document.querySelector(`[role="gridcell"]:not(${gridAttrSelector("markerCell")})`)).not.toBeNull();
  const cut = () => {
    const data = new DataTransfer();
    document.querySelector<HTMLElement>(`[role="gridcell"]:not(${gridAttrSelector("markerCell")})`)!.dispatchEvent(new ClipboardEvent("cut", { bubbles: true, cancelable: true, composed: true, clipboardData: data }));
    return data.getData("text/plain");
  };
  return { store: () => store, cut };
}

describe("a cut event under checkSubtree", () => {
  it.skipIf(!syntheticClipboard)("on a read-only local tree, Ctrl+X copies the checked closed parent with its subtree and changes nothing", async () => {
    const grid = await renderTree();
    grid.store().getState().actions.setRowChecked("p", true);
    expect(grid.cut().split(/\r?\n/).filter(Boolean)).toEqual(["Parent", "One", "Two"]);
    expect(grid.store().getState().data.map((row) => (row as Row).name)).toEqual(["Parent", "One", "Two", "Other"]);
  });

  it.skipIf(!syntheticClipboard)("with unloaded checked rows, Ctrl+X copies nothing and announces the left-out rows", async () => {
    const grid = await renderTree();
    grid.store().getState().actions.setRowChecked("p", true);
    // a server tree reports count null while a checked row has unloaded descendants
    grid.store().setState((s) => ({ treeChecks: { ...s.treeChecks!, count: null } }));
    expect(grid.cut()).toBe("");
    expect(grid.store().getState().liveAnnouncement?.kind).toBe("checkedRowsUnloaded");
  });
});
