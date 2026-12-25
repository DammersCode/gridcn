import Database from "better-sqlite3";
import { act, renderHook, waitFor } from "@testing-library/react";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import type { RowsAnswer } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { columnsFromDrizzleTable, createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";

type Task = { id: number; parentId: number | null; title: string | null; childCount: number };
const tasks = sqliteTable("tasks", { id: integer("id").primaryKey(), parentId: integer("parent_id"), title: text("title") });
const database = new Database(":memory:");
const query = createDrizzleGridQuery<Task>({
  db: drizzle(database),
  table: tasks,
  columns: columnsFromDrizzleTable(tasks, { pick: ["id", "parentId", "title"], overrides: { parentId: { parentKey: true }, title: { searchable: true } } }),
});

// 45 top-level rows; row 1 holds 101, which holds 201.
beforeAll(() => {
  database.exec("create table tasks (id integer primary key, parent_id integer, title text)");
  const insert = database.prepare("insert into tasks values (?, ?, ?)");
  for (let id = 1; id <= 45; id += 1) insert.run(id, null, `Task ${id}`);
  insert.run(101, 1, "Child");
  insert.run(201, 101, "Deep needle");
});
afterAll(() => database.close());
afterEach(() => vi.restoreAllMocks());

function mount(options: Record<string, unknown> = {}) {
  const fetchRows = vi.fn(({ signal, ...request }: { signal: AbortSignal }) => query.fetchRows(request, { signal }) as Promise<RowsAnswer<Task>>);
  const hook = renderHook(() =>
    useDataGridServerRows<Task>({
      mode: "scroll",
      blockSize: 10,
      overscan: 0,
      loadDelayMs: 0,
      getRowId: (row) => String(row.id),
      getParentId: (row) => (row.parentId === null ? null : String(row.parentId)),
      hasChildren: (row) => row.childCount,
      fetchRows,
      ...options,
    }),
  );
  const grid = () => hook.result.current.gridProps;
  return { ...hook, fetchRows, grid, ids: () => grid().data.map((row) => row?.id), show: (start: number, end: number) => act(() => grid().onRenderedRowsChange?.({ start, end })) };
}

describe("a server tree over the query layer", () => {
  it("keeps the size of the top level while later blocks load, without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mount();
    await waitFor(() => expect(t.ids()).toHaveLength(45));
    t.show(10, 20);
    await waitFor(() => expect(t.ids()[15]).toBe(16));
    expect(t.ids()).toHaveLength(45);
    expect(t.result.current.totalRowCount).toBe(45);
    expect(warn).not.toHaveBeenCalled();
  });

  it("opens a parent by its child count, and a search opens the path to a match", async () => {
    const t = mount({ defaultExpanded: { mode: "collapsed", ids: ["1"] } });
    t.show(0, 10);
    await waitFor(() => expect(t.ids().slice(0, 3)).toEqual([1, 101, 2]));
    expect([...t.grid().groupLayout!.tree!.expandable].slice(0, 3)).toEqual([1, 1, 0]);
    act(() => t.grid().onSearchTextChange("needle"));
    await waitFor(() => expect(t.ids()).toEqual([1, 101, 201]));
  });

  it("shows an empty grid after one request when nothing matches", async () => {
    const t = mount();
    await waitFor(() => expect(t.ids()).toHaveLength(45));
    t.fetchRows.mockClear();
    act(() => t.grid().onSearchTextChange("no such task"));
    await waitFor(() => expect(t.ids()).toEqual([]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(t.fetchRows).toHaveBeenCalledTimes(1);
  });
});
