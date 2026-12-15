import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Profiler } from "react";
import { DataGrid } from "../data-grid";
import { columns, makeRows, type Row } from "./perf-probe.test-helper";
import "@/app/global.css";

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** Milliseconds of the render() call through its commit and effects, and the React commits of the mount until it settles; frame waits stay out of the timing, since they round to the display rate. */
async function mount(data: Row[]): Promise<{ ms: number; commits: number }> {
  let commits = 0;
  const start = performance.now();
  const screen = await render(
    <Profiler id="grid" onRender={() => commits++}>
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={data} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>
    </Profiler>,
  );
  const ms = performance.now() - start;
  await frame();
  expect(document.querySelector('[role="row"][data-grid-row-index]')).not.toBeNull();
  for (let i = 0; i < 3; i++) await frame();
  await screen.unmount();
  return { ms, commits };
}

describe("mount cost against the row count", () => {
  it("mounts 100k rows in the time of 1k rows plus a few passes over the rows, in at most 3 commits", { timeout: 120_000, retry: 0 }, async ({ annotate }) => {
    const small = makeRows(1_000);
    const large = makeRows(100_000);
    const best = { small: Infinity, large: Infinity, idMap: Infinity };
    let commits = 0;
    for (let round = 0; round < 11; round++) {
      const a = await mount(small);
      const b = await mount(large);
      const start = performance.now();
      new Map(large.map((row) => [row.id, row]));
      const idMapMs = performance.now() - start;
      commits = Math.max(commits, a.commits, b.commits);
      if (round === 0) continue;
      best.small = Math.min(best.small, a.ms);
      best.large = Math.min(best.large, b.ms);
      best.idMap = Math.min(best.idMap, idMapMs);
    }
    const extra = best.large - best.small;
    await annotate(`1k ${best.small.toFixed(1)} ms, 100k ${best.large.toFixed(1)} ms, id map ${best.idMap.toFixed(1)} ms, ${commits} commits`);
    // The mount and two settle updates; an extra effect that sets state adds one.
    expect(commits).toBeLessThanOrEqual(3);
    // Idle runs measured 0 to 3 id maps; an eager serialization of every row at mount measured 7.
    expect(extra / best.idMap, `1k ${best.small.toFixed(1)} ms, 100k ${best.large.toFixed(1)} ms, id map ${best.idMap.toFixed(1)} ms`).toBeLessThan(4.5);
  });
});
