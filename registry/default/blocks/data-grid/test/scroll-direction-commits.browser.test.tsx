import { page, userEvent } from "vitest/browser";
import { Profiler } from "react";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type ColumnDef } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; [key: string]: string };

const COLUMN_COUNT = 40;
const columns: ColumnDef<Row, unknown>[] = Array.from({ length: COLUMN_COUNT }, (_, i) => ({ id: `c${i}`, header: `C${i}`, accessorKey: `c${i}`, type: "text", width: 120 }));
const rows: Row[] = Array.from({ length: 1000 }, (_, r) => ({ id: `row-${r}`, ...Object.fromEntries(columns.map((column, c) => [column.id, `${r}:${c}`])) }));

const scroller = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const counter = { commits: 0 };

// The scroll debounce and the velocity idle reset run on page timers; under load they can fire after any frame count.
const pendingTimers = new Set<number>();
const realSetTimeout = window.setTimeout;
const realClearTimeout = window.clearTimeout;
// While set, a due timer waits here and runs on release unless it was cleared meanwhile.
let heldTimers: (() => void)[] | null = null;
beforeAll(() => {
  window.setTimeout = ((handler: () => void, ms?: number, ...args: unknown[]) => {
    const id = realSetTimeout(function fire() {
      if (heldTimers) return void heldTimers.push(fire);
      if (pendingTimers.delete(id)) handler(...(args as []));
    }, ms);
    pendingTimers.add(id);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) pendingTimers.delete(id);
    realClearTimeout(id);
  }) as typeof window.clearTimeout;
});
afterAll(() => {
  window.setTimeout = realSetTimeout;
  window.clearTimeout = realClearTimeout;
});

// Settled: no page timer pending, and the commits and scroll offsets unchanged for 24 frames.
const settle = async (stableFrames = 24, maxFrames = 600) => {
  let last = "";
  let stable = 0;
  for (let n = 0; n < maxFrames && stable < stableFrames; n++) {
    await frame();
    const signature = [counter.commits, scroller()?.scrollTop, scroller()?.scrollLeft, pendingTimers.size].join("|");
    stable = signature === last && pendingTimers.size === 0 ? stable + 1 : 0;
    last = signature;
  }
  expect(stable, "the grid settled within 600 frames").toBe(stableFrames);
};

async function renderCounted() {
  counter.commits = 0;
  await render(
    <Profiler id="grid" onRender={() => counter.commits++}>
      <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-90 w-300" />
    </Profiler>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return counter;
}

describe("scroll direction and commits", { timeout: 60_000 }, () => {
  it("commits as often per PageUp as per PageDown", async () => {
    const counter = await renderCounted();
    await userEvent.click(page.getByRole("gridcell", { name: "0:1", exact: true }));
    await settle();
    // a key's focus and scroll-write commits merge or not by event timing (WebKit Linux), so a press counts from its first scroll event
    const commitsPerKey = async (key: string, presses: number) => {
      let commits = 0;
      for (let i = 0; i < presses; i++) {
        let atScroll: number | undefined;
        const onScroll = () => (atScroll ??= counter.commits);
        document.addEventListener("scroll", onScroll, { capture: true });
        await userEvent.keyboard(`{${key}}`);
        await settle();
        document.removeEventListener("scroll", onScroll, { capture: true });
        expect(atScroll, `${key} ${i + 1} scrolls`).toBeDefined();
        commits += counter.commits - atScroll!;
      }
      return commits;
    };
    // Away from the top; each warm-up ends on a page step that follows a page step, so both directions start alike.
    await commitsPerKey("PageDown", 3);
    const down = await commitsPerKey("PageDown", 5);
    await commitsPerKey("PageUp", 2);
    const up = await commitsPerKey("PageUp", 5);
    expect(scroller().scrollTop).toBeGreaterThan(0);
    expect(up).toBe(down);
  });

  it.for([
    ["vertical", "scrollTop", 600],
    ["horizontal", "scrollLeft", 300],
  ] as const)("commits as often per %s scroll step back as forward", async ([axis, property, step]) => {
    const counter = await renderCounted();
    // Starts and ends away from the edge, where the clamped overscan would differ.
    scroller()[property] = 4 * step;
    await settle();
    const commitsPerStep = async (delta: number) => {
      const before = counter.commits;
      for (let i = 0; i < 4; i++) {
        scroller()[property] += delta;
        await settle();
      }
      return counter.commits - before;
    };
    const forward = await commitsPerStep(step);
    const back = await commitsPerStep(-step);
    expect(scroller()[property]).toBe(4 * step);
    expect(back).toBe(forward);
  });
  // Column ids of the first data row, read while the scroll is still going.
  const renderedColumnsWhileScrolling = async (dir: "ltr" | "rtl") => {
    const screen = await render(
      <div dir={dir}>
        <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-90 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await settle();
    const towardEnd = dir === "rtl" ? -1 : 1;
    const seen: string[][] = [];
    // a frame slower than the 150 ms idle reset would end the scroll before the sample, so scrollend and the page timers wait
    const holdScrollEnd = (event: Event) => event.stopImmediatePropagation();
    const release = () => {
      window.removeEventListener("scrollend", holdScrollEnd, { capture: true });
      const due = heldTimers ?? [];
      heldTimers = null;
      due.forEach((fire) => fire());
    };
    // a timed-out sample skips the normal release, and held timers would stall every retry's settle
    onTestFinished(release);
    window.addEventListener("scrollend", holdScrollEnd, { capture: true });
    heldTimers = [];
    for (let i = 0; i < 3; i++) {
      // WebKit can run a frame before the scroll event of this write, so the sample waits for it.
      const scrolled = new Promise((resolve) => scroller().addEventListener("scroll", resolve, { once: true }));
      scroller().scrollLeft += towardEnd * 600;
      await scrolled;
      await frame();
      seen.push([...document.querySelectorAll('[role="row"][data-grid-row-index="0"] [role="gridcell"]')].map((cell) => cell.getAttribute("data-column-id")!));
    }
    release();
    await screen.unmount();
    return seen;
  };

  it("puts the velocity overscan ahead of a scroll toward the inline end in RTL, as in LTR", async () => {
    const ltr = await renderedColumnsWhileScrolling("ltr");
    const rtl = await renderedColumnsWhileScrolling("rtl");
    expect(rtl).toEqual(ltr);
  });
});
