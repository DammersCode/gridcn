import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, useDataGridActions, useDataGridSelectedRows, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { DataGridStatusBar } from "./status-bar";

afterEach(cleanup);

type Row = { id: string; parent: string | null; amount: number };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "amount", header: "Amount", accessorKey: "amount", type: "number" }];
// a > a1, a2; b > b1; c
const rows: Row[] = [
  { id: "a", parent: null, amount: 1 },
  { id: "a1", parent: "a", amount: 10 },
  { id: "a2", parent: "a", amount: 100 },
  { id: "b", parent: null, amount: 1000 },
  { id: "b1", parent: "b", amount: 10000 },
  { id: "c", parent: null, amount: 100000 },
];

let actions: ReturnType<typeof useDataGridActions> | null = null;
let selected: ReturnType<typeof useDataGridSelectedRows> | null = null;
function Probe() {
  actions = useDataGridActions();
  selected = useDataGridSelectedRows();
  return null;
}

const mount = (props: { pageSize?: number } = {}) =>
  render(
    <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} tree={treeData} getParentId={(r) => r.parent} checkSubtree rowMarkers="checkbox" checkedRowsLifetime="across-filters" {...props}>
      <Probe />
      <DataGridStatusBar />
    </DataGridProvider>,
  );

describe("the status bar under checkSubtree", () => {
  it("under across-filters, with every root a checked closed parent, the status bar shows no hidden count and no select-all banner", () => {
    mount();
    act(() => ["a", "b", "c"].forEach((id) => actions!.setRowChecked(id, true)));
    expect(screen.queryByRole("button", { name: /Select all/ })).toBeNull();
    expect(screen.queryByText(/hidden/)).toBeNull();
  });

  it("Sum includes the collapsed checked rows", () => {
    const { container } = mount();
    act(() => actions!.setRowChecked("a", true));
    expect(container.textContent).toContain("Sum 111");
  });

  it("on page 1 of a paged tree the header box shows the select-all banner, and after its button getSelectedRows lists page 2's collapsed descendants in mode ids", () => {
    mount({ pageSize: 2 });
    act(() => actions!.setAllRowsChecked(true));
    fireEvent.click(screen.getByRole("button", { name: /Select all/ }));
    expect(selected).toMatchObject({ mode: "ids", ids: ["a", "a1", "a2", "b", "b1", "c"] });
  });
});

describe("useDataGridSelectedRows under checkSubtree", () => {
  it("useDataGridSelectedRows re-renders when a decision under a closed parent changes", () => {
    mount();
    act(() => actions!.setRowChecked("a", true));
    expect(selected).toMatchObject({ ids: ["a", "a1", "a2"] });
    act(() => actions!.setRowChecked("a2", false));
    expect(selected).toMatchObject({ ids: ["a1"] });
  });
});
