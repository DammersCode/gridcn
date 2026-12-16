import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string; email: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "email", header: "Email", accessorKey: "email" },
];

const initial = (): Row[] => [
  { id: "a", name: "A", email: "a@x" },
  { id: "b", name: "B", email: "b@x" },
];

const needsAt = (row: Row): Record<string, string> | null => (row.email.includes("@") ? null : { email: "needs @" });

function mount(props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const tree = (next: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={initial()} {...next}>
      <Probe />
    </DataGridProvider>
  );
  const view = render(tree(props));
  const state = () => api!.getState();
  return {
    state,
    rerender: (next: Partial<DataGridSyncProps<Row>>) => view.rerender(tree(next)),
    commit: (change: DataChange<unknown>) => act(() => state().actions.commitChange(change)),
    errors: () => Object.fromEntries(state().cellErrors),
    subscribe: (listener: () => void) => api!.subscribe(listener),
  };
}

const flush = () => act(async () => {});
const insertOf = (row: Row, index: number) => ({ type: "insert" as const, rowId: row.id, row, index });
const replaceAll = (rows: Row[]): DataChange<unknown> => ({
  source: "import",
  ops: [...initial().map((row, index) => ({ type: "delete" as const, rowId: row.id, row, index })), ...rows.map(insertOf)],
});

afterEach(() => vi.restoreAllMocks());

describe("commitChange runs validateRow for imports and app changes", () => {
  it("validates 100k imported rows in one commit within a sane budget", () => {
    const validateRow = vi.fn(needsAt);
    const m = mount({ validateRow });
    const rows = Array.from({ length: 100_000 }, (_, i) => ({ id: `n${i}`, name: `N${i}`, email: i % 1000 === 0 ? "bad" : "ok@x" }));
    // A warm-up commit on another grid: the timed commit is the first of this one.
    mount({ validateRow: needsAt }).commit(replaceAll(rows));
    const start = performance.now();
    m.commit(replaceAll(rows));
    const elapsed = performance.now() - start;
    expect(validateRow).toHaveBeenCalledTimes(100_000);
    expect(m.state().cellErrors.size).toBe(100);
    const plainValidateMs = bestMs(() => rows.map(needsAt));
    expect(elapsed).toBeLessThan(budget({ floor: 1000, cap: 3000, k: 300, reference: plainValidateMs }));
  });

  it("settles an async verdict for each of 20k imported rows without a per-row write", async () => {
    const m = mount({ validateRow: (row: Row) => Promise.resolve(needsAt(row)) });
    const rows = Array.from({ length: 20_000 }, (_, i) => ({ id: `n${i}`, name: `N${i}`, email: i % 100 === 0 ? "bad" : "ok@x" }));
    // A warm-up commit on another grid: the timed commit is the first of this one.
    mount({ validateRow: (row: Row) => Promise.resolve(needsAt(row)) }).commit(replaceAll(rows));
    await flush();
    await flush();
    let writes = 0;
    const stop = m.subscribe(() => void writes++);
    const start = performance.now();
    m.commit(replaceAll(rows));
    await flush();
    await flush();
    stop();
    expect(m.state().cellErrors.size).toBe(200);
    const elapsed = performance.now() - start;
    const plainValidateMs = bestMs(() => rows.map((row) => Promise.resolve(needsAt(row))));
    expect(elapsed).toBeLessThan(budget({ floor: 1000, cap: 3000, k: 300, reference: plainValidateMs }));
    expect(writes).toBeLessThan(20);
  });
});
