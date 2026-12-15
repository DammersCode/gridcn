import { trackRenders } from "@/registry/default/blocks/data-grid/test/render-counter.test-helper";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type ColumnDef, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { longTasksObservable, measureScrollLongTasks } from "@/registry/default/blocks/data-grid/test/perf-probe.test-helper";
import { VELOCITY_OVERSCAN_CAP_PX } from "@/registry/default/blocks/data-grid/virtualization/velocity-estimator";
import { fakeServer, type Answer, type Row } from "./group-fake-server.test-helper";
import { MAX_PIVOT_CELLS } from "./group-lists";
import type { ServerRowsRequest } from "./read-answer";
import { useDataGridServerRows, type UseDataGridServerRowsScrollResult } from "./use-data-grid-server-rows";
import "@/app/global.css";

const GROUPS = 100_000;
const KEYS = 200;
const BLOCK = 200;
const IDLE_LOOP_MS = 3;
// The fling took 0-53ms of long tasks with and without 16 spinning node processes, and the loop 2.6-3.5 ms, so k x loop stays under the floor.
// perf.browser.test.tsx measured 585-6399ms on a healthy grid in CI, so CI widens the floor tenfold.
const longTaskBudgetMs = () => budget({ floor: 700, cap: 1000, k: 200 / IDLE_LOOP_MS, reference: plainLoopMs(), ciFactor: 10 });
// The baseline is a grouped grid without pivot of the same size.
// Load stretches the horizontal fling while the plain loop stays at 3-5 ms, so a same-run fling without pivot is the reference; the pivot took 0.66 of it under load.
const horizontalBudgetMs = (baselineMs: number) => budget({ floor: 700, cap: 6000, k: 1.5, reference: baselineMs, ciFactor: 10 });

const SUM = { columnId: "qty", reducer: "sum" } as const;
const pivotColumns = defineColumns<Row>()([
  { id: "region", header: "Region", accessorKey: "region", type: "text", width: 160 },
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 120 },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 100, aggregate: "sum" },
] as const);
const baselineColumns: ColumnDef<Row>[] = [
  ...pivotColumns,
  ...Array.from({ length: KEYS - 1 }, (_, i): ColumnDef<Row> => ({ id: `c${i}`, header: `C${i}`, type: "number", width: 100, accessorFn: (row: Row) => row.qty })),
];

const keys = Array.from({ length: KEYS }, (_, i) => ({ path: [`k${i}`], valueIndex: 0 }));
const cells = Array.from({ length: KEYS }, (_, i) => i);

type Kind = "pivot" | "baseline";
const SPECS: Record<Kind, Partial<ServerSpec>> = {
  pivot: { groupBy: ["region"], aggregates: [SUM], pivot: { columnIds: ["city"] } },
  baseline: { groupBy: ["region"], aggregates: [SUM] },
};

function answerOf(kind: Kind, { start, end }: ServerRowsRequest<never>): Answer {
  const groups = Array.from({ length: Math.min(end, GROUPS) - start }, (_, i) => ({
    key: `g${String(start + i).padStart(6, "0")}`,
    childCount: kind === "pivot" ? 0 : 1,
    totalRowCount: 1,
    aggregates: { qty: start + i },
    ...(kind === "pivot" ? { pivotCells: cells } : null),
  }));
  return { groups, groupCount: GROUPS, totalRowCount: GROUPS, ...(kind === "pivot" ? { pivotColumns: keys, pivotOmitted: 0 } : null) };
}

const serverOf = (kind: Kind) => fakeServer<Row>([], (request) => answerOf(kind, request));
type Server = ReturnType<typeof serverOf>;

function Grid({ kind, server, onServer }: { kind: Kind; server: Server; onServer: (result: UseDataGridServerRowsScrollResult<Row>) => void }) {
  const result = useDataGridServerRows<Row>({ mode: "scroll", fetchRows: server.fetchRows, blockSize: BLOCK, loadDelayMs: 0, defaultSpec: SPECS[kind] });
  useEffect(() => {
    onServer(result);
  });
  return (
    <div style={{ height: 600, width: 1200 }}>
      <DataGridProvider {...result.providerProps} columns={kind === "pivot" ? pivotColumns : baselineColumns}>
        <DataGridRoot className="h-150 w-300" aria-label="Sales" {...result.rootProps}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}

const treegrid = () => document.querySelector<HTMLElement>('[role="treegrid"]')!;
const groupRows = () => [...treegrid().querySelectorAll<HTMLElement>('[role="row"][data-grid-group-row]')];
const cellsOf = (row: Element) => row.querySelectorAll('[role="gridcell"]').length;

/** Resolves once the scroll position, mounted rows and `server` call count hold still for several consecutive frames. */
async function settle(server?: Server, stableFrames = 6, maxFrames = 300) {
  let last = "";
  let stable = 0;
  for (let n = 0; n < maxFrames && stable < stableFrames; n++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const signature = [treegrid()?.scrollTop, treegrid()?.scrollLeft, treegrid() ? groupRows().length : 0, server?.calls.length].join("|");
    stable = signature === last ? stable + 1 : 0;
    last = signature;
  }
}

async function mount(kind: Kind) {
  const server = serverOf(kind);
  let latest!: UseDataGridServerRowsScrollResult<Row>;
  const screen = await render(<Grid kind={kind} server={server} onServer={(result) => (latest = result)} />);
  await vi.waitFor(() => expect(groupRows().length).toBeGreaterThan(5));
  await settle(server);
  return { server, screen, latest: () => latest };
}

const heldBytes = (result: UseDataGridServerRowsScrollResult<Row>) => result.gridProps.groupLayout!.rows.reduce((total, slot) => total + (slot.pivotCells?.byteLength ?? 0), 0);

describe("a pivot grid at 100,000 groups x 200 generated columns", () => {
  it.for<Kind>(["pivot", "baseline"])("keeps a vertical fling with group-block eviction within the long-task budget (%s)", { timeout: 120_000, retry: 0 }, async (kind, { annotate }) => {
    const { server, screen, latest } = await mount(kind);
    const grid = treegrid();
    const rowHeight = groupRows()[0]!.getBoundingClientRect().height;
    const holds = (viewRow: number) => latest().gridProps.groupLayout!.rows.some((slot) => slot.viewRow === viewRow);
    await measureScrollLongTasks(grid, 240, 30);
    // Fill the cache to the cap with far blocks, so every block the fling lands evicts one.
    const farBlocks = Array.from({ length: MAX_PIVOT_CELLS / (KEYS * BLOCK) - 2 }, (_, i) => (100 + i) * BLOCK);
    for (const viewRow of farBlocks) {
      grid.scrollTop = (viewRow + BLOCK / 2) * rowHeight;
      await vi.waitFor(() => expect(holds(viewRow)).toBe(true));
    }
    await settle(server);
    expect(holds(farBlocks[0]!)).toBe(true);
    const callsBefore = server.calls.length;
    const { count, totalMs } = await measureScrollLongTasks(grid, 240, 240);
    await settle(server);
    const landings = server.calls.length - callsBefore;
    await annotate(`perf ${kind} vertical fling: longTasks=${count} total=${Math.round(totalMs)}ms landings=${landings} heldBytes=${heldBytes(latest())}`);
    if (kind === "pivot" && longTasksObservable) expect(totalMs).toBeLessThan(longTaskBudgetMs());
    expect(landings).toBeGreaterThan(1);
    expect(server.calls.every((call) => call.childKind === "groups")).toBe(true);
    if (kind === "pivot") {
      expect(heldBytes(latest())).toBeLessThanOrEqual(MAX_PIVOT_CELLS * 8);
      expect(holds(farBlocks[0]!)).toBe(false);
    }
    await screen.unmount();
  });

  it("keeps a horizontal fling within the long-task budget of the baseline fling, and mounts only the visible columns", { timeout: 180_000, retry: 0 }, async ({ annotate }) => {
    // Without long-task entries the budget compares 0 with 0, and the four flings ran into the 180 s timeout on Linux WebKit.
    if (!longTasksObservable) {
      await horizontalFling("pivot", annotate);
      return;
    }
    const baselineMs = await horizontalFling("baseline", annotate);
    const pivotMs = await horizontalFling("pivot", annotate);
    await annotate(`perf horizontal ratio pivot/baseline=${(pivotMs / Math.max(1, baselineMs)).toFixed(2)}`);
    expect(pivotMs).toBeLessThan(horizontalBudgetMs(baselineMs));
  });

  async function horizontalFling(kind: Kind, annotate: (message: string) => Promise<unknown>): Promise<number> {
    const { screen } = await mount(kind);
    const grid = treegrid();
    const headers = () => grid.querySelectorAll('[role="columnheader"]');
    const cellWidth = headers()[headers().length - 1]!.getBoundingClientRect().width;
    const visible = Math.ceil(grid.clientWidth / cellWidth);
    const bound = visible + 5;
    // Velocity overscan adds two viewports or the px cap, whichever is more, on the leading edge while the fling runs.
    const flingBound = visible + Math.max(2 * visible, Math.ceil(VELOCITY_OVERSCAN_CAP_PX / cellWidth)) + 5;
    const mountedCells = () => Math.max(headers().length, ...groupRows().map(cellsOf));
    const expectOnlyVisibleColumns = () => expect(mountedCells()).toBeLessThanOrEqual(bound);
    expectOnlyVisibleColumns();
    let flingPeak = 0;
    let sampling = true;
    const sample = () => {
      // a timed-out attempt never reaches the finally below, and its grid is unmounted
      if (!sampling || !grid.isConnected) return;
      flingPeak = Math.max(flingPeak, mountedCells());
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    // A 30-frame warm-up after an unmounted grid left up to 2 s of long tasks in the measured fling; it also carries the peak sampler.
    try {
      await measureScrollLongTasks(grid, 240, 240, "horizontal");
    } finally {
      sampling = false;
    }
    const { count, totalMs } = longTasksObservable ? await measureScrollLongTasks(grid, 240, 240, "horizontal") : { count: 0, totalMs: 0 };
    await vi.waitFor(expectOnlyVisibleColumns, { timeout: 2000 });
    const settled = mountedCells();
    await annotate(`perf ${kind} horizontal fling: longTasks=${count} total=${Math.round(totalMs)}ms flingPeak=${flingPeak} flingBound=${flingBound} settled=${settled} bound=${bound}`);
    expect(grid.scrollLeft).toBeGreaterThan(0);
    expect(flingPeak).toBeGreaterThan(0);
    expect(flingPeak).toBeLessThanOrEqual(flingBound);
    expect(settled).toBeLessThanOrEqual(bound);
    await screen.unmount();
    return totalMs;
  }

  // The baseline rows re-render on a landing: their aria-setsize counts the loaded groups, because an open group would need the list count.
  it.for<Kind>(["pivot", "baseline"])("re-renders no header cell on one landing, and under pivot only the landed rows (%s)", async (kind, { annotate }) => {
    const tracker = trackRenders();
    const { server, screen } = await mount(kind);
    const grid = treegrid();
    const rowHeight = groupRows()[0]!.getBoundingClientRect().height;
    let held: ServerRowsRequest<never> | undefined;
    let release: () => void = () => {};
    server.fetchRows.mockImplementationOnce((request) => ((held = request), new Promise<Answer>((resolve) => (release = () => resolve(answerOf(kind, request))))));
    grid.scrollTop = (BLOCK - 5) * rowHeight;
    await vi.waitFor(() => expect(held?.start).toBe(BLOCK));
    await settle(server);
    const before = groupRows().length;
    const lastLoaded = () => groupRows().find((row) => row.getAttribute("aria-posinset") === String(BLOCK))!;
    const setSizeBefore = lastLoaded().getAttribute("aria-setsize");
    tracker.reset();
    release();
    await vi.waitFor(() => expect(groupRows().length).toBeGreaterThan(before));
    await settle(server);
    const landed = groupRows().length - before;
    const snapshot = tracker.snapshot();
    await annotate(`perf ${kind} one landing: landedRows=${landed} groupRowRenders=${tracker.count("DataGridGroupRow")} renders=${JSON.stringify(snapshot)}`);
    // The header layer re-renders with its parent; its memoized cells skip that render.
    expect(Object.entries(snapshot).filter(([name]) => /Header/.test(name) && name !== "DataGridHeader")).toEqual([]);
    if (kind === "pivot") {
      expect(tracker.count("DataGridGroupRow")).toBe(landed);
      expect([setSizeBefore, lastLoaded().getAttribute("aria-setsize")]).toEqual([String(GROUPS), String(GROUPS)]);
    }
    await screen.unmount();
  });
});
