import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, useDataGridActions } from "../data-grid/data-grid";
import { DataGridContextMenu } from "./data-grid-context-menu";
import { useDataGridStoreApi } from "../data-grid/data-grid-sdk";
import { treeData } from "../data-grid/tree-data";
import { useDefaultCellMenuItems, type GridMenuItemSpec } from "./menu-items";

afterEach(cleanup);

type Row = { id: string; parent: string | null; name: string };

const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 120 }] as const);
// p > c1, c2, c3 (closed); q
const rows: Row[] = [
  { id: "p", parent: null, name: "Parent" },
  { id: "c1", parent: "p", name: "One" },
  { id: "c2", parent: "p", name: "Two" },
  { id: "c3", parent: "p", name: "Three" },
  { id: "q", parent: null, name: "Other" },
];

type ItemSpec = Exclude<GridMenuItemSpec, { separator: true }>;
const item = (specs: GridMenuItemSpec[], id: string) => specs.find((s): s is ItemSpec => !("separator" in s) && s.id === id);

let specs: GridMenuItemSpec[] = [];
let renders = 0;
let api: { actions: ReturnType<typeof useDataGridActions>; store: ReturnType<typeof useDataGridStoreApi> } | null = null;
function Probe() {
  renders++;
  api = { actions: useDataGridActions(), store: useDataGridStoreApi() };
  specs = useDefaultCellMenuItems({ row: 0, canInsertRow: false, canDuplicateRow: false, pasteBlocked: false, onPasteBlocked: () => {} });
  return null;
}

function mount() {
  render(
    <DataGridProvider enableRowDelete data={rows} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} checkSubtree rowMarkers="checkbox">
      <DataGridRoot>
        <Probe />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

describe("the context menu under checkSubtree", () => {
  it("the Delete item of a checked closed parent with 3 children reads 'Delete rows' and deletes 4 rows", () => {
    mount();
    act(() => api!.actions.setRowChecked("p", true));
    const remove = item(specs, "delete-rows")!;
    expect(remove.label).toBe("Delete rows");
    act(() => remove.onClick!());
    expect(api!.store.getState().data.map((row) => (row as Row).id)).toEqual(["q"]);
  });

  it("the menu re-renders when a decision under a closed parent changes", () => {
    mount();
    act(() => api!.actions.setRowChecked("p", true));
    const before = renders;
    act(() => api!.actions.setRowChecked("c2", false));
    expect(renders).toBeGreaterThan(before);
    act(() => item(specs, "delete-rows")!.onClick!());
    expect(api!.store.getState().data.map((row) => (row as Row).id)).toEqual(["p", "c2", "q"]);
  });
});

describe("plugin menu items under checkSubtree", () => {
  it("a plugin item gets the ids of the whole checked subtree as targetRowIds", async () => {
    const seen: (readonly string[])[] = [];
    render(
      <DataGridProvider enableRowDelete data={rows} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} checkSubtree rowMarkers="checkbox" checkedRowsLifetime="until-cleared" plugins={[{ name: "p", cellMenuItems: (ctx: { targetRowIds: readonly string[] }) => (seen.push(ctx.targetRowIds), []) }]}>
        <DataGridContextMenu>
          <DataGridRoot>
            <DataGridHeader />
            <DataGridBody />
            <Probe />
          </DataGridRoot>
        </DataGridContextMenu>
      </DataGridProvider>,
    );
    act(() => api!.actions.setRowChecked("p", true));
    await act(async () => { fireEvent.contextMenu([...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((cell) => cell.textContent === "Parent")!); });
    expect(seen.at(-1)).toEqual(["p", "c1", "c2", "c3"]);
  });
});

describe("the cell menu of a tree parent", () => {
  it("offers expand-all and collapse-all beside its own toggle, as a group row does", () => {
    mount();
    expect(item(specs, "toggle-tree-row")).toBeDefined();
    expect([item(specs, "expand-all")!.label, item(specs, "collapse-all")!.label]).toEqual(["Expand all rows", "Collapse all rows"]);
    act(() => item(specs, "expand-all")!.onClick!());
    expect(api!.store.getState().viewIndex).toHaveLength(5);
    act(() => item(specs, "collapse-all")!.onClick!());
    expect(api!.store.getState().viewIndex).toHaveLength(2);
    act(() => api!.actions.setFilterState([{ columnId: "name", operator: "equals", value: "Two" }]));
    expect(item(specs, "toggle-tree-row")).toMatchObject({ disabled: true, tooltip: "A filter or search holds this row open. Clear it to close the row." });
    // They set the open parents that return when the filter clears.
    for (const id of ["expand-all", "collapse-all"]) expect(item(specs, id)!.disabled).toBeFalsy();
  });
});
