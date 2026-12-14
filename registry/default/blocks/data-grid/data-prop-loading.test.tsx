import { act, cleanup, render } from "@testing-library/react";
import { createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid, type ColumnDef, type DataGridApi } from "./data-grid";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [
  { id: "a", name: "A" },
  { id: "b", name: "B" },
];

afterEach(cleanup);

describe("a data prop that is undefined at mount and holds rows later", () => {
  it("never reads as loading, as the store keeps its own rows, and warns once in development", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let load: (() => void) | undefined;
    function Grid() {
      const [data, setData] = useState<readonly Row[] | undefined>(undefined);
      load = () => setData(rows);
      return <DataGrid data={data as readonly Row[]} columns={columns} getRowId={(row) => row.id} aria-label="Rows" />;
    }
    const { container } = render(<Grid />);
    await act(async () => load!());
    expect(container.querySelector("[data-grid-loading-skeleton]")).toBeNull();
    expect(container.querySelector("[aria-busy]")).toBeNull();
    expect(warn.mock.calls.filter((call) => String(call[0]).includes("`data` was undefined at mount"))).toHaveLength(1);
    warn.mockRestore();
  });
});

describe("a controlled grid that deletes its last rows itself", () => {
  it.each([
    ["adopts the change later", true],
    ["keeps its rows", false],
  ])("shows the empty state, not the loading state, while the consumer %s", async (_name, adopts) => {
    const api = createRef<DataGridApi<Row>>();
    let adopt: (() => void) | undefined;
    function Grid() {
      const [data, setData] = useState<readonly Row[]>(rows);
      const onDataChange = (next: readonly Row[]) => {
        if (adopts) adopt = () => setData(next);
      };
      return <DataGrid ref={api} data={data} onDataChange={onDataChange} columns={columns} getRowId={(row) => row.id} aria-label="Rows" />;
    }
    const { container } = render(<Grid />);
    const shown = () => ({
      empty: container.querySelector("[data-grid-empty-state]") !== null,
      skeleton: container.querySelector("[data-grid-loading-skeleton]") !== null,
      busy: container.querySelector("[aria-busy]") !== null,
    });
    act(() => void api.current!.actions.deleteRows(["a", "b"]));
    expect(shown()).toEqual({ empty: true, skeleton: false, busy: false });
    await act(async () => adopt?.());
    expect(shown()).toEqual({ empty: true, skeleton: false, busy: false });
  });
});
