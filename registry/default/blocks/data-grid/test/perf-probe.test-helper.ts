// Shared fixture + probe for the browser perf tests (perf.browser.test.tsx, custom-marker-perf.browser.test.tsx):
// one dataset and one frame-timing probe so the tests stay comparable against each other.

export type Row = { id: string; name: string; email: string; age: number; score: number; active: boolean };

export function makeRows(count: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: `row-${i}`,
      name: `Person ${i}`,
      email: `person${i}@example.com`,
      age: 18 + (i % 60),
      score: i % 100,
      active: i % 2 === 0,
    });
  }
  return rows;
}

export const columns = [
  { id: "id", header: "ID", accessorKey: "id" as const, type: "text" as const, width: 120 },
  { id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 180 },
  { id: "email", header: "Email", accessorKey: "email" as const, type: "text" as const, width: 220 },
  { id: "age", header: "Age", accessorKey: "age" as const, type: "number" as const, width: 80 },
  // checkbox exercises the display-cell render path per window commit (guards the 2026-10-14 display-only-render regression)
  { id: "active", header: "Active", accessorKey: "active" as const, type: "checkbox" as const, width: 80 },
  // currency format exercises the per-cell Intl.NumberFormat path (cache hit + one format call) in the scroll perf tests
  { id: "score", header: "Score", accessorKey: "score" as const, type: "number" as const, width: 100, options: { format: { style: "currency" as const, currency: "USD" } } },
  { id: "col6", header: "Col 6", accessorKey: "score" as const, type: "number" as const, width: 100 },
  { id: "col7", header: "Col 7", accessorKey: "score" as const, type: "number" as const, width: 100 },
  { id: "col8", header: "Col 8", accessorKey: "score" as const, type: "number" as const, width: 100 },
];

/**
 * Drives `frames` scroll steps of `deltaPerFrame` px each and measures the synchronous JS+layout
 * cost each step forces: the scroll-listener/React-commit chain, then a forced layout read
 * (`getBoundingClientRect`) so the browser can't defer the resulting reflow past the measurement
 * window. A plain `requestAnimationFrame`-per-step variant was tried first and rejected: in headless
 * Chromium both scroll speeds comfortably fit inside one vsync period at this dataset size, so the
 * loop just measures the display's refresh rate for both — it can't see the JS-side cost gap this
 * test exists to catch.
 */
export async function measureScrollFps(grid: HTMLElement, deltaPerFrame: number, frames: number): Promise<number> {
  const maxScrollTop = grid.scrollHeight - grid.clientHeight;
  let scrollTop = 0;
  const start = performance.now();
  for (let i = 0; i < frames; i++) {
    scrollTop = (scrollTop + deltaPerFrame) % Math.max(1, maxScrollTop);
    grid.scrollTop = scrollTop;
    grid.dispatchEvent(new Event("scroll"));
    grid.getBoundingClientRect(); // force layout to flush synchronously, standing in for the paint boundary
  }
  const elapsedMs = performance.now() - start;
  return (frames / elapsedMs) * 1000;
}

/** Median ratio of `subjectMs` to `referenceMs` over rounds that time both in turn, so a slow or busy machine slows both sides of a ratio. */
export async function pairedMedianRatio(subjectMs: () => number | Promise<number>, referenceMs: () => number | Promise<number>, rounds = 7): Promise<number> {
  const ratios: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const subject = await subjectMs();
    ratios.push(subject / (await referenceMs()));
  }
  return ratios.sort((a, b) => a - b)[Math.floor(rounds / 2)]!;
}

/** Same-run reference for a full-window swap: milliseconds per step that replaces a window of 40 plain rows with 9 text cells and flushes the layout. */
export function plainWindowSwapMs(steps: number): number {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "height:600px;width:1200px;overflow:auto";
  let text = 0;
  const start = performance.now();
  for (let step = 0; step < steps; step++) {
    const rows = Array.from({ length: 40 }, () => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;height:36px";
      for (let i = 0; i < 9; i++) {
        const cell = row.appendChild(document.createElement("div"));
        cell.style.cssText = "width:120px;padding:0 8px;overflow:hidden;white-space:nowrap";
        cell.textContent = `cell ${text++}`;
      }
      return row;
    });
    host.replaceChildren(...rows);
    host.getBoundingClientRect();
  }
  const elapsedMs = performance.now() - start;
  host.remove();
  return elapsedMs / steps;
}

/** Whether the engine reports `longtask` entries; WebKit and Firefox do not, so a long-task total there is always 0. */
export const longTasksObservable = PerformanceObserver.supportedEntryTypes.includes("longtask");

/**
 * rAF-paced fling scroll reporting long tasks (over 50ms) via PerformanceObserver. The tight-loop
 * probe above measures synchronous JS cost per step; this one measures wall-clock jank the way the
 * browser reports it, where frames actually paint. Headless Chromium only (the `longtask` entry).
 */
export function measureScrollLongTasks(
  grid: HTMLElement,
  peakPxPerFrame: number,
  frames: number,
  axis: "vertical" | "horizontal" = "vertical",
): Promise<{ count: number; totalMs: number }> {
  return new Promise((resolve) => {
    const longTaskMs: number[] = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTaskMs.push(entry.duration);
    });
    observer.observe({ entryTypes: ["longtask"] });
    const vertical = axis === "vertical";
    const maxOffset = vertical ? grid.scrollHeight - grid.clientHeight : grid.scrollWidth - grid.clientWidth;
    let offset = 0;
    let frame = 0;
    const step = () => {
      offset = (offset + peakPxPerFrame) % Math.max(1, maxOffset);
      if (vertical) grid.scrollTop = offset;
      else grid.scrollLeft = offset;
      grid.dispatchEvent(new Event("scroll"));
      frame += 1;
      if (frame < frames) {
        requestAnimationFrame(step);
      } else {
        observer.disconnect();
        resolve({ count: longTaskMs.length, totalMs: longTaskMs.reduce((a, b) => a + b, 0) });
      }
    };
    requestAnimationFrame(step);
  });
}

export type JumpSequenceResult = {
  longestFrameMs: number;
  framesOver33: number;
  framesOver50: number;
  frames: number;
  longTaskMs: number[];
  maxRowsRendered: number;
};

export const JUMP_FRACTIONS = [0, 0.75, 0.5, 0.9, 0.1, 1];

/** Sets scrollTop to each fraction of the scrollable height, `gapMs` apart, while an rAF loop records frame gaps and long tasks. */
export function measureJumpSequence(grid: HTMLElement, fractions: number[], gapMs: number): Promise<JumpSequenceResult> {
  return new Promise((resolve) => {
    const longTaskMs: number[] = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTaskMs.push(entry.duration);
    });
    observer.observe({ entryTypes: ["longtask"] });
    const maxScrollTop = grid.scrollHeight - grid.clientHeight;
    const deltas: number[] = [];
    let maxRowsRendered = 0;
    let last = performance.now();
    let running = true;
    const tick = (now: number) => {
      deltas.push(now - last);
      last = now;
      maxRowsRendered = Math.max(maxRowsRendered, grid.querySelectorAll('[role="row"]').length);
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    let index = 0;
    const jump = () => {
      grid.scrollTop = Math.round(maxScrollTop * fractions[index]!);
      grid.dispatchEvent(new Event("scroll"));
      index += 1;
      if (index < fractions.length) {
        setTimeout(jump, gapMs);
        return;
      }
      setTimeout(() => {
        running = false;
        requestAnimationFrame(() => {
          for (const entry of observer.takeRecords()) longTaskMs.push(entry.duration);
          observer.disconnect();
          resolve({
            longestFrameMs: deltas.reduce((a, b) => Math.max(a, b), 0),
            framesOver33: deltas.filter((d) => d > 33).length,
            framesOver50: deltas.filter((d) => d > 50).length,
            frames: deltas.length,
            longTaskMs,
            maxRowsRendered,
          });
        });
      }, gapMs);
    };
    jump();
  });
}
