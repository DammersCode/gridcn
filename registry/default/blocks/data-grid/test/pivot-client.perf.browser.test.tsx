import { trackRenders } from "./render-counter.test-helper";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type ColumnDef, type DataGridApi } from "../data-grid";
import { untilStable } from "./frame-wait.test-helper";
import { budget, plainLoopMs } from "./perf-budget.test-helper";
import { measureScrollLongTasks } from "./perf-probe.test-helper";
import "@/app/global.css";

const ROWS = 100_000;
const GROUPS = 5_000;
const KEYS = 200;
const IDLE_LOOP_MS = 3;
// Idle: 0ms of long tasks; perf.browser.test.tsx measured 585-6399ms on a healthy grid in CI, so CI widens the floor tenfold and the budget rises with the same-run loop slowdown.
const longTaskBudgetMs = () => budget({ floor: 700, cap: 1000, k: 200 / IDLE_LOOP_MS, reference: plainLoopMs(), ciFactor: 10 });
// A fixed ceiling: under 16 and 32 spinning node processes the plain loop rose at most 1.4x (2.5-2.7 to 3.7 ms) while this fling rose up to 5x (472-677 to 3345 ms).
const baselineCeilingMs = () => budget({ floor: 4000, cap: 4000, ciFactor: 10 });
// The same-run fling without pivot is the reference, because it slows down with the pivot: under the same load it took 700-3345 ms and the pivot 0-1719 ms, a ratio of 0.19-0.64, above k, so only the CI floor holds it under heavy load.
const horizontalBudgetMs = (baselineMs: number) => budget({ floor: 700, cap: 1200, k: 0.3, reference: baselineMs, ciFactor: 10 });

type Row = { id: string; region: string; year: string; qty: number };

const columns = defineColumns<Row>()([
  { id: "region", header: "Region", accessorKey: "region", type: "text", width: 160 },
  { id: "year", header: "Year", accessorKey: "year", type: "text", width: 100 },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 100, aggregate: "sum" },
] as const);
const baselineColumns: ColumnDef<Row>[] = [...columns, ...Array.from({ length: KEYS - 1 }, (_, i): ColumnDef<Row> => ({ id: `c${i}`, header: `C${i}`, type: "number", width: 100, accessorFn: (row: Row) => row.qty }))];

const data: Row[] = Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, region: `g${String(i % GROUPS).padStart(4, "0")}`, year: `k${String(Math.trunc(i / GROUPS) * 10 + (i % 10)).padStart(3, "0")}`, qty: i % 97 }));

const treegrid = () => document.querySelector<HTMLElement>('[role="treegrid"]')!;
const groupRows = () => [...treegrid().querySelectorAll<HTMLElement>('[role="row"][data-grid-group-row]')];
const settle = () => untilStable(() => `${groupRows().length}:${treegrid().scrollHeight}:${treegrid().scrollWidth}`);

async function mount(pivot = true) {
  const ref = createRef<DataGridApi<Row>>();
  const start = performance.now();
  const screen = await render(
    <div style={{ height: 600, width: 1200 }}>
      <DataGrid ref={ref} columns={pivot ? columns : baselineColumns} data={data} getRowId={(row) => row.id} groupBy={["region"]} {...(pivot ? { defaultPivot: { columnIds: ["year"] } } : null)} className="h-150 w-300" aria-label="Sales" />
    </div>,
  );
  await vi.waitFor(() => expect(groupRows().length).toBeGreaterThan(5));
  const mountMs = performance.now() - start;
  await settle();
  return { screen, api: () => ref.current!, mountMs };
}

async function fling(direction: "vertical" | "horizontal", pivot: boolean, annotate: (message: string) => Promise<unknown>): Promise<number> {
  const { screen } = await mount(pivot);
  const grid = treegrid();
  // A short warm-up after an unmounted grid leaves its long tasks in the measured fling.
  await measureScrollLongTasks(grid, 240, 240, direction);
  const { count, totalMs } = await measureScrollLongTasks(grid, 240, 240, direction);
  await annotate(`perf client ${pivot ? "pivot" : "baseline"} ${direction} fling: longTasks=${count} total=${Math.round(totalMs)}ms`);
  expect(direction === "vertical" ? grid.scrollTop : grid.scrollLeft).toBeGreaterThan(0);
  await screen.unmount();
  return totalMs;
}

describe("a client pivot of 100,000 rows into 5,000 group rows x 200 generated columns", () => {
  it("mounts with the held set at the cell cap", { timeout: 120_000 }, async ({ annotate }) => {
    const { screen, api, mountMs } = await mount();
    const s = api().store.getState();
    expect(s.pivot?.columns).toHaveLength(KEYS);
    expect(s.viewIndex).toHaveLength(GROUPS);
    await annotate(`perf client pivot mount: ${Math.round(mountMs)}ms`);
    await screen.unmount();
  });

  it("keeps a vertical fling within the long-task budget", { timeout: 120_000 }, async ({ annotate }) => {
    expect(await fling("vertical", true, annotate)).toBeLessThan(longTaskBudgetMs());
  });

  it("keeps a horizontal fling within the long-task budget of the same grid without pivot, and that grid within its ceiling", { timeout: 180_000 }, async ({ annotate }) => {
    const baselineMs = await fling("horizontal", false, annotate);
    const pivotMs = await fling("horizontal", true, annotate);
    await annotate(`perf client horizontal ratio pivot/baseline=${(pivotMs / Math.max(1, baselineMs)).toFixed(2)}`);
    expect(baselineMs).toBeLessThan(baselineCeilingMs());
    expect(pivotMs).toBeLessThan(horizontalBudgetMs(baselineMs));
  });

  it("re-renders only the group row that holds an edited row, and no header cell", { timeout: 120_000 }, async ({ annotate }) => {
    const tracker = trackRenders();
    const { screen, api } = await mount();
    const generated = api().store.getState().pivot!.columns;
    tracker.reset();
    api().actions.updateCells([{ rowId: "r2", columnId: "qty", value: 1_000 }], { source: "stream" });
    await settle();
    const snapshot = tracker.snapshot();
    await annotate(`perf client pivot one edit: renders=${JSON.stringify(snapshot)}`);
    expect(tracker.count("DataGridGroupRow")).toBe(1);
    expect(Object.entries(snapshot).filter(([name]) => /Header/.test(name))).toEqual([]);
    expect(api().store.getState().pivot!.columns).toBe(generated);
    await screen.unmount();
  });
});
