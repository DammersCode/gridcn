import { act, fireEvent, render } from "@testing-library/react";
import { toast } from "sonner";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Profiler, useEffect, type ReactNode } from "react";
import { useStore } from "zustand";
import { afterEach, describe, expect, it, vi } from "vitest";
import { benchStore, registerDriver } from "../app/benchmark/_lib/bench-store";
import type { GridDriver } from "../app/benchmark/_lib/driver";
import { startRun, stopRun } from "../app/benchmark/_lib/run-control";
import type { Task } from "../app/benchmark/_lib/runner";
import { animate } from "../app/benchmark/_lib/sampler";
import { BenchmarkApp } from "../app/benchmark/_components/benchmark-app";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { loading: vi.fn(), dismiss: vi.fn() }) }));

function fakeDriver(): GridDriver {
  const scrollEl = document.createElement("div");
  return { scrollEl, reset: () => {}, rowAt: () => undefined, rowCount: () => 0, rowHeight: () => 36, sort: () => {} };
}

// jsdom lays nothing out, so the stage registers a driver over a detached element instead of mounting a grid.
vi.mock("../app/benchmark/_components/stage", () => ({
  Stage: function FakeStage(): ReactNode {
    const stage = useStore(benchStore, (state) => state.stage);
    useEffect(() => {
      registerDriver(stage, fakeDriver());
      return () => registerDriver(stage, null);
    }, [stage]);
    return <div data-testid="stage" />;
  },
}));

afterEach(() => {
  stopRun();
  benchStore.setState({ running: false, results: [], previous: {} });
});

async function waitForIdle() {
  await vi.waitFor(() => expect(benchStore.getState().running).toBe(false), { timeout: 10_000 });
}

describe("benchmark page", () => {
  it("imports no other grid library", () => {
    const dir = join(process.cwd(), "app/benchmark");
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file));
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(/@mui|react-data-grid|mui-x/);
  });

  it("renders the controls, the dev-build warning, and starts and stops a run", async () => {
    const view = render(<BenchmarkApp />);
    expect(view.getByRole("heading", { name: "gridcn benchmark" })).toBeTruthy();
    await vi.waitFor(() => expect(view.getByText(/dev mode/)).toBeTruthy());
    expect(view.getByText(/depend on your machine/)).toBeTruthy();
    expect(view.queryByRole("group", { name: "Grids" })).toBeNull();
    expect(view.container.textContent).not.toMatch(/MUI|react-data-grid/);

    fireEvent.click(view.getByRole("button", { name: "Run benchmark" }));
    expect(benchStore.getState().running).toBe(true);
    await vi.waitFor(() => expect(view.getByRole("button", { name: "Stop" })).toBeTruthy());

    fireEvent.click(view.getByRole("button", { name: "Stop" }));
    await waitForIdle();
    expect(view.getByRole("button", { name: "Run benchmark" })).toBeTruthy();
    view.unmount();
  });

  it("commits the page at the start and the end of a run only, and renders the results table once", async () => {
    let commits = 0;
    const view = render(
      <Profiler id="page" onRender={() => commits++}>
        <BenchmarkApp />
      </Profiler>,
    );
    // The banner measures the display refresh rate once after load.
    await vi.waitFor(() => expect(view.getByText(/Hz display/)).toBeTruthy());
    const step = (id: string): Task["step"] => ({
      id,
      name: id,
      kind: "flat",
      needs: [],
      run: ({ signal, driver }) => animate(signal, 150, () => void (driver.scrollEl.scrollTop += 10)),
    });
    const tasks: Task[] = ["a", "b", "c", "d"].map((id) => ({ kind: "flat", rows: 10_000, step: step(id) }));
    commits = 0;
    await act(async () => {
      await startRun(tasks);
    });
    await waitForIdle();
    expect(benchStore.getState().results.map((entry) => entry.outcome.status)).toEqual(["done", "done", "done", "done"]);
    expect(view.getAllByRole("button", { name: /^Rerun / })).toHaveLength(4);
    // One commit when the run starts (Stop replaces Run), one when the results land.
    expect(commits).toBe(2);
    view.unmount();
  }, 30_000);

  it("shows the running step's fps and slowest frame in the toast at the live interval, also on a one-step run", async () => {
    const loading = vi.mocked(toast.loading);
    loading.mockClear();
    const view = render(<BenchmarkApp />);
    const step: Task["step"] = {
      id: "only",
      name: "Only step",
      kind: "flat",
      needs: [],
      run: ({ signal, driver }) => animate(signal, 1300, () => void (driver.scrollEl.scrollTop += 10)),
    };
    await act(async () => {
      await startRun([{ kind: "flat", rows: 10_000, step }]);
    });
    const descriptions = loading.mock.calls.map(([, options]) => String(options?.description));
    expect(descriptions[0]).toContain("Now: measuring");
    const live = descriptions.filter((text) => /Now: \d+ fps, [\d.]+ ms slowest frame/.test(text));
    // Two 500 ms ticks inside 1.3 s, plus the flush when the step ends; never one update per frame.
    expect(live.length).toBeGreaterThanOrEqual(2);
    expect(live.length).toBeLessThanOrEqual(4);
    view.unmount();
  }, 30_000);
});
