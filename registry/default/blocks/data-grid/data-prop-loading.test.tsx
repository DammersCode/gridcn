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

const rows2: Row[] = [{ id: "c", name: "C" }];

/** A grid whose `data` prop the test sets; `step(next)` renders it with `next`. */
function mountData(initial: readonly Row[] | undefined, extra: { defaultData?: readonly Row[] } = {}) {
  const api = createRef<DataGridApi<Row>>();
  let step: (next: readonly Row[] | undefined) => void = () => {};
  function Grid() {
    const [data, setData] = useState(initial);
    step = setData;
    return <DataGrid ref={api} data={data} {...extra} columns={columns} getRowId={(row) => row.id} aria-label="Rows" />;
  }
  const { container } = render(<Grid />);
  return { container, step: (next: readonly Row[] | undefined) => act(async () => step(next)), ids: () => api.current!.store.getState().data.map((row) => (row as Row).id) };
}

describe("a data prop that turns defined after the mount", () => {
  it("from undefined makes the grid controlled: it adopts the rows, reads as loading only until then, and warns nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mountData(undefined);
    await t.step(rows);
    expect(t.ids()).toEqual(["a", "b"]);
    expect(t.container.querySelector("[data-grid-loading-skeleton]")).toBeNull();
    expect(t.container.querySelector("[aria-busy]")).toBeNull();
    await t.step(rows2);
    expect(t.ids()).toEqual(["c"]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("from rows through undefined to new rows, as a query key change does, adopts the new rows and warns nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mountData(rows);
    await t.step(undefined);
    expect(t.ids()).toEqual(["a", "b"]);
    await t.step(rows2);
    expect(t.ids()).toEqual(["c"]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("next to defaultData keeps the seeded rows, as defaultData owns the grid", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mountData(undefined, { defaultData: rows });
    await t.step(rows2);
    expect(t.ids()).toEqual(["a", "b"]);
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
