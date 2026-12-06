import type { BenchCell, GridDriver, StreamReorder } from "./driver";
import { animate, createRandom, nextFrame, pause } from "./sampler";
import { viewportRowIds, type BenchmarkStep, type StepCtx } from "./step-helpers";

/** Rows a live tick patches: every visible row, the rest picked at random from the view. Two cells each. */
export const FEED_ROWS_PER_TICK = 500;

/** Rows a re-sorting tick patches: under the grid's limit of 256 rows for a re-sort of the touched rows only. */
export const RESORT_ROWS_PER_TICK = 100;

/** One tick of a deterministic live feed: new `score` and `age` values for `rows` rows. */
export function feedTick(driver: GridDriver, random: () => number, rows = FEED_ROWS_PER_TICK): BenchCell[] {
  const ids = viewportRowIds(driver).slice(0, rows);
  const total = driver.rowCount();
  for (let tries = 0; ids.length < rows && tries < rows * 2; tries++) {
    const row = driver.rowAt(Math.floor(random() * total));
    if (row) ids.push(row.id);
  }
  return ids.flatMap((rowId): BenchCell[] => [
    { rowId, columnId: "score", value: Math.round(random() * 1000) / 10 },
    { rowId, columnId: "age", value: 18 + Math.floor(random() * 50) },
  ]);
}

/** Streams one tick per frame for `ms`, and scrolls `scrollPx` per frame while it does. */
export function feed({ driver, signal }: StepCtx, ms: number, reorder: StreamReorder, scrollPx = 0): Promise<void> {
  const random = createRandom(7);
  const rows = reorder === "frame" ? RESORT_ROWS_PER_TICK : FEED_ROWS_PER_TICK;
  return animate(signal, ms, () => {
    driver.stream?.(feedTick(driver, random, rows), reorder);
    if (scrollPx) driver.scrollEl.scrollTop += scrollPx;
  });
}

/** Streams one tick per frame in the background until the returned stop call; for phases that drive other input meanwhile. */
export function backgroundFeed({ driver, signal }: StepCtx, reorder: StreamReorder): () => Promise<void> {
  const random = createRandom(11);
  let on = true;
  const loop = (async () => {
    while (on && !signal.aborted) {
      driver.stream?.(feedTick(driver, random), reorder);
      await nextFrame();
    }
  })();
  return async () => {
    on = false;
    await loop;
  };
}

/** Sorts by score as setup: the sort steps time the sort, so its frame stays out of this row. */
async function sortFirst(ctx: StepCtx): Promise<void> {
  ctx.driver.sort?.([{ columnId: "score", direction: "desc" }]);
  await pause(ctx.signal, 2);
  ctx.phase("");
}

export const LIVE_STEPS: readonly BenchmarkStep[] = [
  {
    id: "live-feed-scroll",
    name: "Live feed while scrolling",
    kind: "live",
    needs: ["stream"],
    run: (ctx) => feed(ctx, 3000, "defer", 120),
  },
  {
    id: "live-feed-sorted",
    name: "Live feed under a sort",
    kind: "live",
    needs: ["stream", "sort"],
    run: async (ctx) => {
      await sortFirst(ctx);
      await feed(ctx, 2500, "defer");
    },
  },
  {
    id: "live-feed-resort",
    name: "Live feed with re-sort",
    kind: "live",
    needs: ["stream", "sort"],
    run: async (ctx) => {
      await sortFirst(ctx);
      await feed(ctx, 2500, "frame");
    },
  },
];

export const PINNED_FEED_STEP: BenchmarkStep = {
  id: "pinned-feed",
  name: "Pinned: Live feed with totals",
  kind: "pinned",
  needs: ["pinColumns", "stream"],
  run: async (ctx) => {
    ctx.driver.pinColumns?.(true);
    await feed(ctx, 3000, "defer", 120);
  },
};
