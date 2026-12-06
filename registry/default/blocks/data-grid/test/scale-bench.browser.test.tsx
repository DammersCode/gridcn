import { commands } from "vitest/browser";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "../data-grid";
import type { DataGridApi } from "../plugin-types";
import "@/app/global.css";

// Opt-in: the run skips unless `GRID_SCALE_BENCH=1` exposes gc to the page:
// `GRID_SCALE_BENCH=1 npx vitest run registry/default/blocks/data-grid/test/scale-bench.browser.test.tsx --project browser`.
// Writes `.crew/scale-bench-<rows>.json` per row count: median of RUNS runs of the synchronous cost of mount, group build, expand all and a 60-step scroll burst (each flushed through `act`), and the JS heap the mounted grid holds per row.
const RUNS = 5;
const SIZES = [10_000, 100_000, 1_000_000];
const SCROLL_FRAMES = 60;

type Row = { id: string; name: string; age: number; score: number; g1: string; g2: string };

const columns = defineColumns<Row>()([
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 120 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 180 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
  { id: "score", header: "Score", accessorKey: "score", type: "number", width: 100, aggregate: "sum" },
  { id: "g1", header: "G1", accessorKey: "g1", type: "text", width: 100 },
  { id: "g2", header: "G2", accessorKey: "g2", type: "text", width: 100 },
] as const);

const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, name: `Person ${i}`, age: 18 + (i % 60), score: i % 100, g1: `a${i % 40}`, g2: `b${Math.floor(i / 40) % 25}` }));

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;

const forceGc = (): boolean => {
  const gc: unknown = Reflect.get(window, "gc");
  if (typeof gc !== "function") return false;
  gc();
  return true;
};

async function heapMb(): Promise<number> {
  for (let i = 0; i < 3; i++) {
    forceGc();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const memory: unknown = Reflect.get(performance, "memory");
  const used = typeof memory === "object" && memory !== null ? Reflect.get(memory, "usedJSHeapSize") : 0;
  return (typeof used === "number" ? used : 0) / 1048576;
}

describe.skipIf(Reflect.get(window, "gc") === undefined)("scale bench", () => {
  it.each(SIZES)("measures %i rows", { timeout: 900_000 }, async (count) => {
    const data = makeRows(count);
    const mount: number[] = [];
    const group: number[] = [];
    const expandAll: number[] = [];
    const scroll: number[] = [];
    let gridBytesPerRow = 0;
    for (let run = 0; run < RUNS; run++) {
      const handles: DataGridApi<Row>[] = [];
      const heapUnmounted = run === 0 ? await heapMb() : 0;
      const start = performance.now();
      const screen = await render(<DataGrid ref={(handle) => void (handle && handles.push(handle))} data={data} columns={columns} getRowId={(row) => row.id} className="h-150 w-300" />);
      mount.push(performance.now() - start);
      await vi.waitFor(() => expect(document.querySelectorAll('[role="row"]').length).toBeGreaterThan(5));
      const handle = handles[0];
      if (!handle) throw new Error("no api handle");

      await act(async () => handle.actions.setSorts([{ columnId: "name", direction: "desc" }]));
      if (run === 0) gridBytesPerRow = (((await heapMb()) - heapUnmounted) * 1048576) / count;

      const grid = document.querySelector<HTMLElement>('[role="grid"]');
      if (!grid) throw new Error("no grid");
      const firstCell = () => document.querySelector('[role="gridcell"]')?.textContent;
      const firstCellBefore = firstCell();
      const burstStart = performance.now();
      for (let step = 1; step <= SCROLL_FRAMES; step++) {
        await act(async () => {
          grid.scrollTop = (step * 240) % Math.max(1, grid.scrollHeight - grid.clientHeight);
          grid.dispatchEvent(new Event("scroll"));
        });
        grid.getBoundingClientRect();
      }
      scroll.push(performance.now() - burstStart);
      expect(firstCell()).not.toBe(firstCellBefore);

      await act(async () => handle.actions.setSorts([]));
      let t = performance.now();
      await act(async () => handle.actions.setGroupBy(["g1", "g2"]));
      group.push(performance.now() - t);
      expect(document.querySelectorAll('[data-grid-group-row]').length).toBeGreaterThan(5);
      expect(document.querySelectorAll('[role="row"]:not([data-grid-group-row]) [role="gridcell"]').length).toBe(0);
      t = performance.now();
      await act(async () => void handle.actions.expandAll());
      expandAll.push(performance.now() - t);
      expect(document.querySelectorAll('[role="row"]:not([data-grid-group-row]) [role="gridcell"]').length).toBeGreaterThan(0);
      await screen.unmount();
    }
    const result = { rows: count, runs: RUNS, mountMs: median(mount), groupBuildMs: median(group), expandAllMs: median(expandAll), scrollBurstMs: median(scroll), scrollSteps: SCROLL_FRAMES, gridBytesPerRow: Math.round(gridBytesPerRow), dataRows: data.length };
    await commands.writeFile(`.crew/scale-bench-${count}.json`, JSON.stringify(result));
    expect(result.mountMs).toBeGreaterThan(0);
  });
});
