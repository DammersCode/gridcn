import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";
import { useDataGridHistory, type UseDataGridHistoryResult } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { useDataGridServerRows } from "./data-grid-server";

afterEach(cleanup);

type Row = { id: string } & Record<string, string>;
const col = (id: string): ColumnDef<Row, unknown> => ({ id, header: id, accessorKey: id });
const answer = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

type Source = {
  getRowId: (row: Row) => string;
  fetchRows: (window: { start: number; end: number }) => Promise<{ rows: Row[]; totalRowCount: number }>;
  onSave: (change: DataChange<Row>) => Promise<void>;
};

function useScroll(source: Source) {
  const { providerProps, gridProps } = useDataGridServerRows<Row>({ ...source, mode: "scroll", loadDelayMs: 0 });
  return { providerProps, showRows: () => gridProps.onRenderedRowsChange?.({ start: 0, end: 3 }) };
}

function usePages(source: Source) {
  const { providerProps } = useDataGridServerRows<Row>(source);
  return { providerProps, showRows: () => {} };
}

it.each([
  ["scroll", useScroll],
  ["pages", usePages],
])("undo and redo of a text past the last row and column reach the server (%s)", async (_mode, useSource) => {
  let table: Row[] = [{ id: "r0", a: "a0" }, { id: "r1", a: "a1" }];
  let created = 0;
  let store!: StoreApi<DataGridStoreState>;
  let history!: UseDataGridHistoryResult<Row>;
  let showRows!: () => void;
  function Probe() {
    const raw = useDataGridRawStore();
    store = raw;
    return null;
  }
  function App() {
    const [columns, setColumns] = useState([col("a")]);
    const result = useDataGridHistory<Row>();
    history = result;
    const server = useSource({
      getRowId: (row) => row.id,
      fetchRows: async ({ start, end }) => {
        await answer();
        return { rows: table.slice(start, end), totalRowCount: table.length };
      },
      onSave: async ({ ops }) => {
        await answer();
        for (const op of ops) {
          if (op.type === "insert") table = table.concat(op.row);
          else if (op.type === "delete") table = table.filter((row) => row.id !== op.rowId);
          else table = table.map((row) => (row.id === op.rowId ? op.row : row));
        }
      },
    });
    showRows = server.showRows;
    return (
      <DataGridProvider<Row>
        {...server.providerProps}
        columns={columns}
        plugins={[result.plugin]}
        spareRow="grow"
        spareColumn="grow"
        createRow={() => ({ id: `new${created++}` })}
        columnActions={{
          insert: async ({ index, count, column }) => {
            await answer();
            setColumns((prev) => prev.toSpliced(index, 0, ...(column ? [column] : Array.from({ length: count }, (_, i) => col(`n${index + i}`)))));
          },
          remove: (ids) => setColumns((prev) => prev.filter(({ id }) => !ids.includes(id))),
        }}
      >
        <DataGridRoot aria-label="Sheet">
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<App />);
  const get = () => store.getState();
  const saved = () => table.map((row) => [row["a"] ?? "", row["n1"] ?? ""]);
  const shown = () => get().data.map((row) => get().visibleColumns.map(({ id }) => (row as Row)[id] ?? ""));
  await waitFor(() => expect(shown()).toEqual([["a0"], ["a1"]]));

  act(() => get().actions.startEditingAt({ row: 2, col: 1 }, "x"));
  act(() => getInternalActions(store)._commitBlankEdit("x"));
  const written = [["a0", ""], ["a1", ""], ["", "x"]];
  await waitFor(() => expect(saved()).toEqual(written));
  // jsdom draws no rows, so the test reports the ones a browser would load again
  act(showRows);
  await waitFor(() => expect(shown()).toEqual(written));

  act(() => history.undo());
  await waitFor(() => expect([saved(), shown()]).toEqual([[["a0", ""], ["a1", ""]], [["a0"], ["a1"]]]));

  act(() => history.redo());
  await waitFor(() => expect([saved(), shown()]).toEqual([written, written]));
});
