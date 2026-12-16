import { describe, expect, it, vi } from "vitest";
import type { GridDriver } from "../app/benchmark/_lib/driver";
import { runTasks, type Task } from "../app/benchmark/_lib/runner";
import { animate } from "../app/benchmark/_lib/sampler";

function fakeDriver(): GridDriver {
  const scrollEl = document.createElement("div");
  let writes = 0;
  return { scrollEl, reset: () => {}, rowAt: () => undefined, rowCount: () => 0, rowHeight: () => 36, gridWork: () => ++writes, sort: () => {} };
}

describe("runTasks warm-up", () => {
  it("runs a step once unmeasured before its measured passes", { timeout: 30_000 }, async () => {
    const run = vi.fn<Task["step"]["run"]>(({ signal }) => animate(signal, 30, () => {}));
    const task: Task = { kind: "flat", rows: 10_000, step: { id: "s", name: "s", kind: "flat", needs: [], run } };
    const results = await runTasks([task], { signal: new AbortController().signal, mountStage: async () => fakeDriver(), onProgress: () => {} });
    expect(results.map((r) => r.outcome.status)).toEqual(["done"]);
    expect(run.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
