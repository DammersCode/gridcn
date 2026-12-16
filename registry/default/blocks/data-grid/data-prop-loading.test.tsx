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
function mountData(initial: readonly Row[] | undefined, extra: { defaultData?: readonly Row[]; createRow?: () => Row } = {}) {
  const api = createRef<DataGridApi<Row>>();
  let step: (next: readonly Row[] | undefined) => void = () => {};
  function Grid() {
    const [data, setData] = useState(initial);
    step = setData;
    return <DataGrid ref={api} data={data} {...extra} columns={columns} getRowId={(row) => row.id} aria-label="Rows" />;
  }
  const { container } = render(<Grid />);
  return { api, container, step: (next: readonly Row[] | undefined) => act(async () => step(next)), ids: () => api.current!.store.getState().data.map((row) => (row as Row).id) };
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

  it("from undefined while loading never shows the empty state before the adopted rows", async () => {
    let finish = () => {};
    function Grid() {
      const [query, setQuery] = useState<{ data?: readonly Row[]; loading: boolean }>({ loading: true });
      finish = () => setQuery({ data: rows, loading: false });
      return <DataGrid data={query.data} loading={query.loading} columns={columns} getRowId={(row) => row.id} aria-label="Rows" />;
    }
    const { container } = render(<Grid />);
    const emptyShown: boolean[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node instanceof Element && (node.matches("[data-grid-empty-state]") || node.querySelector("[data-grid-empty-state]"))) emptyShown.push(true);
    });
    observer.observe(container, { childList: true, subtree: true });
    await act(async () => finish());
    for (const record of observer.takeRecords()) for (const node of record.addedNodes) if (node instanceof Element && node.querySelector("[data-grid-empty-state]")) emptyShown.push(true);
    observer.disconnect();
    expect(container.querySelectorAll('[role="row"][data-grid-row-index]')).toHaveLength(2);
    expect(emptyShown).toEqual([]);
  });

  it("after an empty defaultData seed does not read as loading once a data prop arrives", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mountData(undefined, { defaultData: [] });
    await t.step(rows);
    expect(t.ids()).toEqual([]);
    expect(t.container.querySelector("[data-grid-loading-skeleton]")).toBeNull();
    expect(t.container.querySelector("[aria-busy]")).toBeNull();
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

  it("after a defaultData seed keeps the seeded rows and says so once in development", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mountData(undefined, { defaultData: rows });
    await t.step(rows2);
    expect(t.ids()).toEqual(["a", "b"]);
    const texts = warn.mock.calls.map((call) => String(call[0]));
    expect(texts.filter((text) => text.includes("`data` arrived after a `defaultData` seed"))).toHaveLength(1);
    expect(texts.some((text) => text.includes("`data` wins"))).toBe(false);
    warn.mockRestore();
  });

  it("after a defaultData seed keeps the seeded rows when the later render drops defaultData", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = createRef<DataGridApi<Row>>();
    let swap = () => {};
    function Grid() {
      const [props, setProps] = useState<{ data?: readonly Row[]; defaultData?: readonly Row[] }>({ defaultData: rows });
      swap = () => setProps({ data: rows2 });
      return <DataGrid ref={api} {...props} columns={columns} getRowId={(row) => row.id} aria-label="Rows" />;
    }
    render(<Grid />);
    await act(async () => swap());
    expect(api.current!.store.getState().data.map((row) => (row as Row).id)).toEqual(["a", "b"]);
    warn.mockRestore();
  });

  it("after the grid wrote its own rows keeps them", async () => {
    const t = mountData(undefined, { createRow: () => ({ id: "own", name: "Own" }) });
    act(() => void t.api.current!.actions.insertRows(0, 1));
    expect(t.ids()).toEqual(["own"]);
    await t.step(rows2);
    expect(t.ids()).toEqual(["own"]);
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
