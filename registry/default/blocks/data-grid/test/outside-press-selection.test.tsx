import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGrid } from "../data-grid";
import { hasCellSelection } from "../interaction/dispatch-grid-action";
import { useDataGridRawStore, type DataGridStoreState } from "../store";

type Row = { id: string; name: string };

const data: Row[] = [
  { id: "1", name: "Alice" },
  { id: "2", name: "Bob" },
];
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const getRowId = (row: Row) => row.id;

afterEach(cleanup);

function mountWithRange(buttonProps: Record<string, string>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const ref = { rowId: "1", columnId: "name" };
  const selection = { anchor: ref, range: { start: ref, end: ref }, rangeStack: [], rowIds: [], columnIds: [] };
  const view = render(
    <>
      <button type="button" data-testid="outside" {...buttonProps} />
      <DataGrid data={data} columns={columns} getRowId={getRowId} defaultSelection={selection} aria-label="People">
        <Probe />
      </DataGrid>
    </>,
  );
  return { api: () => api!, button: view.getByTestId("outside") };
}

const press = (el: Element) => el.dispatchEvent(new MouseEvent("pointerdown", { button: 0, bubbles: true }));

describe("outside press and the cell range", () => {
  it("an unmarked outside press clears the cell range", () => {
    const { api, button } = mountWithRange({});
    expect(hasCellSelection(api().getState().selection)).toBe(true);
    press(button);
    expect(hasCellSelection(api().getState().selection)).toBe(false);
  });

  it("an outside press on an element marked data-grid-keep-selection keeps the cell range", () => {
    const { api, button } = mountWithRange({ "data-grid-keep-selection": "" });
    press(button);
    expect(hasCellSelection(api().getState().selection)).toBe(true);
  });
});
