import type { BenchFilter, BenchSort } from "./driver";
import { animate, pause } from "./sampler";
import { afterwards, maxScroll, wheel, type BenchmarkStep, type StepCtx } from "./step-helpers";

// A text sort keeps the replace frame over one vsync on every run; a number sort sat on the edge.
const NAME_ASC: BenchSort = { columnId: "name", direction: "asc" };
const NAME_HAS_E: BenchFilter = { columnId: "name", operator: "contains", value: "e" };

/** Hands the grid a new array of all rows 3 times, each measured from the call to its paint. */
async function replaceThrice(ctx: StepCtx): Promise<void> {
  for (let seed = 1; seed <= 3 && !ctx.signal.aborted; seed++) {
    const replace = ctx.driver.replaceData?.(seed);
    if (replace) await ctx.measure(replace);
    await afterwards(ctx);
  }
}

/** The ids of `count` view rows from `first` on. */
function rowIdsFrom(ctx: StepCtx, first: number, count: number): string[] {
  const ids: string[] = [];
  const end = Math.min(first + count, ctx.driver.rowCount());
  for (let index = first; index < end; index++) {
    const row = ctx.driver.rowAt(index);
    if (row) ids.push(row.id);
  }
  return ids;
}

/** Scrolls to the middle of the rows and returns the first visible view row there. */
async function middle(ctx: StepCtx): Promise<number> {
  ctx.driver.scrollEl.scrollTop = maxScroll(ctx.driver.scrollEl).top / 2;
  await pause(ctx.signal, 2);
  return Math.floor(ctx.driver.scrollEl.scrollTop / ctx.driver.rowHeight());
}

async function rowOperations(ctx: StepCtx, count: number): Promise<void> {
  const { driver, measure } = ctx;
  const at = await middle(ctx);
  await measure(() => driver.insertRows?.(at, count));
  const inserted = rowIdsFrom(ctx, at, count);
  await measure(() => driver.deleteRows?.(inserted));
  const kept = rowIdsFrom(ctx, at, count);
  await measure(() => driver.duplicateRows?.(kept));
  await afterwards(ctx);
}

/** Drags a column edge from 220 to 80 to 400 px, one width per frame, then commits the width. */
async function dragWidth(ctx: StepCtx, columnId: string): Promise<void> {
  await animate(ctx.signal, 1500, (progress) => {
    const width = progress < 0.4 ? 220 - (progress / 0.4) * 140 : 80 + ((progress - 0.4) / 0.6) * 320;
    ctx.driver.resizeColumn?.(columnId, Math.round(width), false);
  });
  await ctx.measure(() => ctx.driver.resizeColumn?.(columnId, 400, true));
}

export const DATA_STEPS: readonly BenchmarkStep[] = [
  {
    id: "data-replace",
    name: "Replace and append rows",
    kind: "data",
    needs: ["replaceData", "appendRows", "sort", "filter"],
    run: async (ctx) => {
      ctx.phase("replace all");
      await replaceThrice(ctx);
      ctx.phase("replace under a sort");
      ctx.driver.sort?.([NAME_ASC]);
      await pause(ctx.signal, 2);
      await replaceThrice(ctx);
      ctx.phase("replace under a sort and filter");
      ctx.driver.filter?.([NAME_HAS_E]);
      await pause(ctx.signal, 2);
      await replaceThrice(ctx);
      ctx.phase("append 1,000 rows 5 times");
      ctx.driver.sort?.([]);
      ctx.driver.filter?.([]);
      await pause(ctx.signal, 2);
      for (let i = 0; i < 5 && !ctx.signal.aborted; i++) {
        const append = ctx.driver.appendRows?.(1000);
        if (append) await ctx.measure(append);
      }
      await afterwards(ctx);
    },
  },
  {
    id: "data-row-operations",
    name: "Insert, delete, and duplicate rows",
    kind: "data",
    needs: ["insertRows", "deleteRows", "duplicateRows"],
    run: async (ctx) => {
      ctx.phase("1 row");
      await rowOperations(ctx, 1);
      ctx.phase("1,000 rows");
      await rowOperations(ctx, 1000);
    },
  },
  {
    id: "data-check-all",
    name: "Check all rows and scroll",
    kind: "data",
    needs: ["checkAllRows"],
    run: async (ctx) => {
      await ctx.measure(() => ctx.driver.checkAllRows?.(true));
      await wheel(800, 1000)(ctx);
      await ctx.measure(() => ctx.driver.checkAllRows?.(false));
    },
  },
  {
    id: "data-export-csv",
    name: "Export the view to CSV",
    kind: "data",
    needs: ["exportCsv"],
    readsOnly: true,
    run: async (ctx) => {
      for (let i = 0; i < 3 && !ctx.signal.aborted; i++) {
        let bytes = 0;
        await ctx.measure(async () => {
          bytes = (await ctx.driver.exportCsv?.()) ?? 0;
        });
        if (bytes === 0) throw new Error("the export wrote no bytes");
      }
    },
  },
];

export const RESIZE_STEP: BenchmarkStep = {
  id: "flat-resize",
  name: "Resize a column and autosize all",
  kind: "flat",
  needs: ["resizeColumn", "autosizeColumns"],
  run: async (ctx) => {
    await dragWidth(ctx, "email");
    for (let i = 0; i < 3 && !ctx.signal.aborted; i++) {
      ctx.driver.resizeColumn?.("email", 120 + i * 60, true);
      await pause(ctx.signal, 1);
      await ctx.measure(() => ctx.driver.autosizeColumns?.());
    }
  },
};

export const AUTO_HEIGHTS_RESIZE_STEP: BenchmarkStep = {
  id: "heights-auto-resize",
  name: "Auto heights: Resize a column",
  kind: "heights",
  needs: ["setRowHeights", "resizeColumn"],
  run: async (ctx) => {
    ctx.driver.setRowHeights?.("auto");
    await pause(ctx.signal, 2);
    await dragWidth(ctx, "name");
  },
};

/** Collapses and opens the first root or group 3 times; the step expands everything first. */
async function toggleFirst(ctx: StepCtx): Promise<void> {
  for (let i = 0; i < 6 && !ctx.signal.aborted; i++) await ctx.measure(() => ctx.driver.toggleRow?.(0));
}

export const TREE_TOGGLE_STEP: BenchmarkStep = {
  id: "tree-toggle",
  name: "Toggle one node",
  kind: "tree",
  needs: ["expandAll", "toggleRow"],
  run: async (ctx) => {
    ctx.driver.expandAll?.();
    await pause(ctx.signal, 2);
    await toggleFirst(ctx);
  },
};

export const GROUP_TOGGLE_STEP: BenchmarkStep = {
  id: "grouped-toggle",
  name: "Toggle one group",
  kind: "grouped",
  needs: ["groupBy", "expandAll", "toggleRow"],
  run: async (ctx) => {
    ctx.driver.groupBy?.(["role"]);
    ctx.driver.expandAll?.();
    await pause(ctx.signal, 2);
    await toggleFirst(ctx);
  },
};
