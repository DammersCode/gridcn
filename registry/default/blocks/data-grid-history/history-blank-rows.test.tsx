import { act, render } from "@testing-library/react";
import { expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { pasteText } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { DataGridProvider, DataGridRoot } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState, type UseDataGridStateResult } from "./use-data-grid-state";

type Row = { id: string; name: string };

function mount() {
  let next = 0;
  let store!: StoreApi<DataGridStoreState>;
  let state!: UseDataGridStateResult<Row>;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  function App() {
    const result = useDataGridState<Row>([{ id: "a", name: "Ada" }]);
    state = result;
    return (
      <DataGridProvider {...result} columns={[{ id: "name", header: "Name", accessorKey: "name" as const }]} spareRow="grow" createRow={() => ({ id: `new${next++}`, name: "" })}>
        <DataGridRoot aria-label="People">
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<App />);
  return { get: () => store.getState(), store, names: () => store.getState().data.map((row) => (row as Row).name), undo: () => act(() => state.history.undo()), redo: () => act(() => state.history.redo()) };
}

it("one undo takes back a write into a blank row with the empty rows above it, and one redo brings them back", () => {
  const grid = mount();
  act(() => grid.get().actions.startEditingAt({ row: 3, col: 0 }, "x"));
  act(() => grid.get().actions.commitEditing("x"));
  expect(grid.names()).toEqual(["Ada", "", "", "x"]);
  grid.undo();
  expect(grid.names()).toEqual(["Ada"]);
  grid.redo();
  expect(grid.names()).toEqual(["Ada", "", "", "x"]);
});

it("one undo takes back a paste that starts on data and ends in the blanks", () => {
  const grid = mount();
  act(() => grid.get().actions.selectCellAt({ row: 0, col: 0 }));
  act(() => void pasteText(grid.get(), grid.get().actions, "x\ny\nz", undefined, grid.store));
  expect(grid.names()).toEqual(["x", "y", "z"]);
  grid.undo();
  expect(grid.names()).toEqual(["Ada"]);
});
