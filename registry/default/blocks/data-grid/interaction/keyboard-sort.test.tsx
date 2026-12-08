import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef } from "../data-grid";
import { useDataGridStoreApi } from "../store";

type Row = { id: string; name: string };

const rows: Row[] = [{ id: "a", name: "b" }, { id: "b", name: "a" }];
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "fixed", header: "Fixed", accessorKey: "name", sortable: false },
];

afterEach(cleanup);

// jsdom performs no layout; the row window reads clientHeight.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

function pressColumnKey(col: number, props: Record<string, unknown> = {}) {
  let store: ReturnType<typeof useDataGridStoreApi> | null = null;
  function Probe() {
    store = useDataGridStoreApi();
    return null;
  }
  render(<DataGrid defaultData={rows} columns={columns} getRowId={(r: Row) => r.id} aria-label="People" toolbar={<Probe />} {...props} />);
  act(() => store!.getState().actions.selectCellAt({ col, row: 0 }));
  fireEvent.keyDown(screen.getByRole("grid"), { key: "ArrowDown", shiftKey: true, altKey: true });
  return store!;
}

const ariaSort = (name: string) => screen.getByRole("columnheader", { name }).getAttribute("aria-sort");

it("sorts the active column on the column menu key when the grid has no header menu", () => {
  pressColumnKey(0);
  expect(ariaSort("Name")).toBe("ascending");
});

it("leaves a sortable: false column unsorted", () => {
  const store = pressColumnKey(1);
  expect(store.getState().sortState).toEqual([]);
});

it("asks the server through onSortStateChange under sortMode server", () => {
  const onSortStateChange = vi.fn();
  pressColumnKey(0, { sortMode: "server", onSortStateChange });
  expect(onSortStateChange.mock.calls.at(-1)?.[0]).toEqual([{ columnId: "name", direction: "asc" }]);
});

it("opens the header menu and keeps the sort when the grid has one", () => {
  const onOpen = vi.fn();
  const store = pressColumnKey(0, { renderHeaderMenu: ({ trigger }: { trigger: ReactElement }) => <span onClickCapture={onOpen}>{trigger}</span> });
  expect(store.getState().sortState).toEqual([]);
  expect(onOpen).toHaveBeenCalledTimes(1);
});
