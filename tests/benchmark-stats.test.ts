import { describe, expect, it } from "vitest";
import { bestOfPasses, fpsTone, isSteadyPass, percentChange, percentile, summarizeFrames, totalsOf, LONG_FRAME_MS } from "../app/benchmark/_lib/frame-stats";
import { browserName } from "../app/benchmark/_lib/environment";
import { resultsToMarkdown } from "../app/benchmark/_lib/report";
import { planTasks, precheck, runTasks, type ResultEntry } from "../app/benchmark/_lib/runner";
import { STEPS } from "../app/benchmark/_lib/steps";

describe("frame stats", () => {
  it("takes the nearest-rank percentile of unsorted values", () => {
    const values = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(values, 0.99)).toBe(99);
    expect(percentile(values, 0.5)).toBe(50);
    expect(percentile([7, 3], 0.99)).toBe(7);
    expect(percentile([], 0.99)).toBe(0);
  });

  it("summarizes frame gaps into fps, slowest frame, P99, janks, and the slowest update", () => {
    const frames = [...Array.from({ length: 98 }, () => 16), 60, 120];
    const metrics = summarizeFrames(frames, [5, 30], 70);
    expect(metrics.frames).toBe(100);
    expect(metrics.durationMs).toBe(98 * 16 + 180);
    expect(metrics.fps).toBeCloseTo(100_000 / metrics.durationMs);
    expect(metrics.maxFrameMs).toBe(120);
    expect(metrics.p99FrameMs).toBe(60);
    expect(metrics.janks).toBe(2);
    expect(metrics.longTaskMs).toBe(70);
    expect(metrics.maxUpdateMs).toBe(30);
    expect(summarizeFrames([16], [], 0).maxUpdateMs).toBeNull();
  });

  it("calls a pass steady when no frame reaches 1.5 times the median frame", () => {
    const vsync = 1000 / 60;
    expect(isSteadyPass(summarizeFrames([vsync, vsync, vsync + 0.4], [], 0))).toBe(true);
    expect(isSteadyPass(summarizeFrames([vsync, vsync, 2 * vsync], [], 0))).toBe(false);
    // Every frame dropped alike is the steady speed of a slow step, not a one-off.
    expect(isSteadyPass(summarizeFrames([2 * vsync, 2 * vsync, 2 * vsync], [], 0))).toBe(true);
    expect(isSteadyPass(summarizeFrames([], [], 0))).toBe(true);
  });

  it("reports the pass with the lowest slowest frame and keeps the worst frame of all passes", () => {
    const dropped = summarizeFrames([16, 16, 33, 16], [], 0);
    const clean = summarizeFrames([16, 17, 16, 16], [], 0);
    const best = bestOfPasses([dropped, clean]);
    expect(best?.maxFrameMs).toBe(17);
    expect(best?.fps).toBe(clean.fps);
    expect(best?.worstFrameMs).toBe(33);
    expect(best?.passes).toBe(2);
    // A stall in every pass stays in the result.
    expect(bestOfPasses([summarizeFrames([16, 80], [], 0), summarizeFrames([16, 70], [], 0)])?.maxFrameMs).toBe(70);
    expect(bestOfPasses([])).toBeNull();
  });

  it("counts a frame as a jank only above the limit", () => {
    expect(summarizeFrames([LONG_FRAME_MS, LONG_FRAME_MS + 1], [], 0).janks).toBe(1);
  });

  it("weights the total fps by frames and keeps the slowest frame of any step", () => {
    const a = summarizeFrames(Array.from({ length: 60 }, () => 1000 / 60), [], 0);
    const b = summarizeFrames(Array.from({ length: 30 }, () => 1000 / 30), [], 10);
    const totals = totalsOf([a, b]);
    expect(totals?.fps).toBeCloseTo(45);
    expect(totals?.maxFrameMs).toBeCloseTo(1000 / 30);
    expect(totals?.longTaskMs).toBe(10);
    expect(totalsOf([])).toBeNull();
  });

  it("colors fps green from 55, amber from 30, red below", () => {
    expect([fpsTone(60), fpsTone(55), fpsTone(54.9), fpsTone(30), fpsTone(29)]).toEqual(["good", "good", "warn", "warn", "bad"]);
  });

  it("compares a run against the one before", () => {
    expect(percentChange(45, 60)).toBe(-25);
    expect(percentChange(45, undefined)).toBeNull();
    expect(percentChange(45, 0)).toBeNull();
  });
});

describe("environment", () => {
  it("names the browser and its major version from the user agent", () => {
    expect(browserName("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36")).toBe("Chrome 142");
    expect(browserName("Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36 Edg/142.0.1")).toBe("Edge 142");
    expect(browserName("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15")).toBe("Safari 18");
    expect(browserName("")).toBe("unknown browser");
  });
});

describe("benchmark plan", () => {
  it("runs every tablecn step on the flat table", () => {
    const names = STEPS.filter((step) => step.kind === "flat").map((step) => step.name);
    for (const name of ["Wheel scroll", "Fast fling", "Scrollbar drag", "Random jumps", "Horizontal scroll", "Diagonal scroll", "Filter", "Sort, filter, and scroll", "Search", "Row height", "Edit viewport cells", "Bulk edit viewport cells", "Select all and scroll"]) {
      expect(names).toContain(name);
    }
  });

  it("gives every step a unique id", () => {
    expect(new Set(STEPS.map((step) => step.id)).size).toBe(STEPS.length);
  });

  it("marks a row count over the kind's cap as skipped", () => {
    const tasks = planTasks({ kinds: ["tree"], rowCounts: [10_000, 500_000] });
    const outcomes = tasks.map((task) => [task.rows, precheck(task)?.status ?? "run"] as const);
    expect(outcomes).toContainEqual([10_000, "run"]);
    expect(outcomes).toContainEqual([500_000, "skipped"]);
  });

  it("writes no row for a step that a stop interrupts while its grid mounts", async () => {
    const controller = new AbortController();
    const tasks = planTasks({ kinds: ["flat"], rowCounts: [10_000] }).slice(0, 2);
    const results = await runTasks(tasks, {
      signal: controller.signal,
      onProgress: () => {},
      mountStage: () => {
        controller.abort();
        return Promise.reject(new Error("stopped"));
      },
    });
    expect(results).toEqual([]);
  });

  it("writes markdown with a totals row and the dev-build warning", () => {
    const metrics = summarizeFrames([16, 16, 60], [], 0);
    const results: ResultEntry[] = [
      { kind: "flat", rows: 10_000, key: "a", stepId: "flat-wheel", stepName: "Wheel scroll", outcome: { status: "done", metrics } },
      { kind: "flat", rows: 10_000, key: "b", stepId: "flat-multi-sort", stepName: "Multi-column sort", outcome: { status: "unsupported", missing: ["multiSort"] } },
    ];
    const markdown = resultsToMarkdown(results, { mode: "development", isDev: true, commit: null, userAgent: "test", browser: "Chrome 142", devicePixelRatio: 2, refreshHz: 120, hasHeapApi: false, deviceMemoryGb: null, hardwareConcurrency: 8 });
    expect(markdown).toContain("| Wheel scroll | 10,000 | 33 | 60 ms | 60 ms | 1 | 60 ms | 1 | - |");
    expect(markdown).toContain("not supported (multiSort)");
    expect(markdown).toContain("| **Total** | | 33 | 60 ms | | | | 1 | |");
    expect(markdown).toContain("Development build: not comparable.");
    expect(markdown).toContain("_development build, Chrome 142, 8 cores, 2x pixel ratio, 120 Hz display_");
  });
});
