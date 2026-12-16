import { describe, expect, it } from "vitest";
import type { GridDriver } from "../app/benchmark/_lib/driver";
import { bestOfPasses, fpsTone, hasStall, isSteadyPass, percentChange, percentile, summarizeFrames, totalsOf, updateTone, worseText, LONG_FRAME_MS } from "../app/benchmark/_lib/frame-stats";
import { totalsText } from "../app/benchmark/_lib/run-control";
import { mergeResults } from "../app/benchmark/_lib/bench-store";
import { browserName } from "../app/benchmark/_lib/environment";
import { resultsToMarkdown } from "../app/benchmark/_lib/report";
import { bestPhases, idleStepError, isSteadyRun, planTasks, precheck, resultKey, runTasks, type ResultEntry } from "../app/benchmark/_lib/runner";
import { createRandom, type PhaseMetrics } from "../app/benchmark/_lib/sampler";
import { KINDS, STEPS, stepsOfKind } from "../app/benchmark/_lib/steps";
import { keysDue, KEYS_PER_SECOND } from "../app/benchmark/_lib/steps-input";
import { pasteBlock } from "../app/benchmark/_lib/steps-journeys";
import { feedTick, FEED_ROWS_PER_TICK } from "../app/benchmark/_lib/steps-live";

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

  it("keeps the janks, P99, and slowest frame of a dropped pass in the worst figures and the totals", () => {
    const stalled = summarizeFrames([16, 16, 120, 16], [], 0);
    const clean = summarizeFrames([16, 17, 16, 16], [], 0);
    const best = bestOfPasses([stalled, clean]);
    expect(best?.janks).toBe(0);
    expect(best?.worstJanks).toBe(1);
    expect(best?.worstP99FrameMs).toBe(120);
    expect(best && hasStall(best)).toBe(true);
    const totals = best && totalsOf([best]);
    expect(totals?.maxFrameMs).toBe(17);
    expect(totals?.worstFrameMs).toBe(120);
    expect(totals?.worstJanks).toBe(1);
    expect(totals && totalsText(totals)).toMatch(/17 ms slowest frame \(worst 120 ms\) · 0 janks \(worst 1\)$/);
    expect(worseText("17 ms", "17 ms")).toBeNull();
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
    expect(markdown).toContain("| Wheel scroll | 10,000 | 33 | 60 ms | 60 ms | 1 | 60 ms | 60 ms | 1 | 1 | - | - |");
    expect(markdown).toContain("not supported (multiSort)");
    expect(markdown).toContain("| **Total** | | 33 | 60 ms | 60 ms | | | | 1 | 1 | | |");
    expect(markdown).toContain("Development build: not comparable.");
    expect(markdown).toContain("_development build, Chrome 142, 8 cores, 2x pixel ratio, 120 Hz display_");
  });
});

describe("copy during a run", () => {
  it("marks the finished rows as a run in progress, and copies one line before any step finished", () => {
    const metrics = summarizeFrames([16, 16], [], 0);
    const done: ResultEntry[] = [{ kind: "flat", rows: 10_000, key: "a", stepId: "flat-wheel", stepName: "Wheel scroll", outcome: { status: "done", metrics } }];
    const partial = resultsToMarkdown(done, null, { done: 1, total: 18 }).split("\n");
    expect(partial[0]).toBe("_Run in progress: 1 of 18 steps finished._");
    expect(partial.some((line) => line.startsWith("| Wheel scroll |"))).toBe(true);
    expect(resultsToMarkdown([], null, { done: 0, total: 18 })).toBe("_Run in progress: 0 of 18 steps finished, nothing to copy yet._");
    expect(resultsToMarkdown(done, null)).not.toContain("Run in progress");
  });
});

describe("new steps", () => {
  const phase = (name: string, frames: number[], writes: number | null = 1): PhaseMetrics => ({ name, metrics: { ...summarizeFrames(frames, [], 0), gridWork: writes } });

  it("gives every step group steps and every step a known group", () => {
    for (const kind of KINDS) expect(stepsOfKind(kind.id).length).toBeGreaterThan(0);
    expect(STEPS.every((step) => KINDS.some((kind) => kind.id === step.kind))).toBe(true);
  });

  it("keys a phase row apart from its step and the other phases", () => {
    const spec = { kind: "journey", rows: 10_000 } as const;
    expect(resultKey(spec, "journey-finance")).toBe("journey|10000|journey-finance");
    expect(resultKey(spec, "journey-finance", "feed")).toBe("journey|10000|journey-finance#feed");
  });

  it("reports the best pass of each phase on its own", () => {
    const best = bestPhases([
      [phase("a", [16, 40]), phase("b", [16, 16])],
      [phase("a", [16, 20]), phase("b", [16, 30])],
    ]);
    expect(best.map((entry) => [entry.name, entry.metrics.maxFrameMs, entry.metrics.passes])).toEqual([
      ["a", 20, 2],
      ["b", 16, 2],
    ]);
    expect(bestPhases([])).toEqual([]);
  });

  it("calls a pass steady only when every phase is", () => {
    expect(isSteadyRun([phase("a", [16, 16]), phase("b", [16, 16])])).toBe(true);
    expect(isSteadyRun([phase("a", [16, 16]), phase("b", [16, 40])])).toBe(false);
  });

  it("fails a step that made the grid do no work in any pass, and passes one that is not counted", () => {
    expect(idleStepError([[phase("a", [16], 0)], [phase("a", [16], 0)]])).toMatch(/no work/);
    expect(idleStepError([[phase("a", [16], 0), phase("b", [16], 3)]])).toBeNull();
    expect(idleStepError([[phase("a", [16], null)]])).toBeNull();
  });

  it("colors an update by the INP bands", () => {
    expect([updateTone(200), updateTone(201), updateTone(500), updateTone(501)]).toEqual(["good", "warn", "warn", "bad"]);
  });

  it("sends held keys by the clock, so a faster display sends no more keys", () => {
    expect(keysDue(1000)).toBe(KEYS_PER_SECOND);
    expect(keysDue(2000)).toBe(60);
    expect(keysDue(30)).toBe(0);
  });

  it("patches the same rows with the same values in each run of a live feed", () => {
    const rows = Array.from({ length: 2000 }, (_, n) => ({ id: `row-${n}`, n, name: "", email: "", age: 30, active: true, role: "User", joined: "2024-01-01", score: 1 }));
    // The feed reads only the scroll position and height of the scroll element.
    const driver: GridDriver = { scrollEl: { scrollTop: 0, clientHeight: 360 } as HTMLElement, reset: () => {}, rowAt: (i) => rows[i], rowCount: () => rows.length, rowHeight: () => 36, gridWork: () => 0 };
    const first = feedTick(driver, createRandom(7));
    expect(first).toHaveLength(FEED_ROWS_PER_TICK * 2);
    expect(first.slice(0, 2).map((cell) => cell.rowId)).toEqual(["row-0", "row-0"]);
    expect(feedTick(driver, createRandom(7))).toEqual(first);
  });

  it("builds a paste block of tab-separated rows", () => {
    const block = pasteBlock(2).split("\n");
    expect(block).toHaveLength(2);
    expect(block[1]?.split("\t")).toEqual(["Pasted 1", "pasted1@example.com", "21", "1"]);
  });
});

describe("results merge", () => {
  const metrics = summarizeFrames([16, 16], [], 0);
  const row = (stepId: string, phase: string, status: "done" | "error"): ResultEntry => ({
    kind: "journey",
    rows: 10_000,
    key: resultKey({ kind: "journey", rows: 10_000 }, stepId, phase),
    stepId,
    stepName: phase ? `${stepId}: ${phase}` : stepId,
    outcome: status === "done" ? { status, metrics } : { status, message: "failed" },
  });

  it("replaces every row of a rerun step in place, so no phase or error row of the run before stays", () => {
    const before = [row("a", "", "done"), row("b", "one", "done"), row("b", "two", "done"), row("c", "", "done")];
    const failed = mergeResults(before, {}, [row("b", "", "error")]);
    expect(failed.results.map((entry) => entry.key.split("|").at(-1))).toEqual(["a", "b", "c"]);
    expect(Object.keys(failed.previous)).toEqual([before[1]?.key, before[2]?.key]);
    const fixed = mergeResults(failed.results, failed.previous, [row("b", "one", "done"), row("b", "two", "done")]);
    expect(fixed.results.map((entry) => entry.stepName)).toEqual(["a", "b: one", "b: two", "c"]);
    expect(mergeResults(before, {}, [row("d", "", "done")]).results.at(-1)?.stepId).toBe("d");
  });
});
