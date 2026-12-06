import type { BenchCell, BenchmarkKind, Capability, GridDriver } from "./driver";
import { animate, createRandom, pause, type Measure } from "./sampler";

export type StepCtx = { driver: GridDriver; signal: AbortSignal; measure: Measure };

export type BenchmarkStep = {
  id: string;
  name: string;
  kind: BenchmarkKind;
  needs: readonly Capability[];
  run(ctx: StepCtx): Promise<void>;
};

export type KindInfo = { id: BenchmarkKind; label: string; maxRows: number };

export const KINDS: readonly KindInfo[] = [
  { id: "flat", label: "Flat table", maxRows: 1_000_000 },
  { id: "pinned", label: "Pinned rows and columns", maxRows: 1_000_000 },
  { id: "heights", label: "Variable and auto row heights", maxRows: 1_000_000 },
  { id: "tree", label: "Tree data", maxRows: 100_000 },
  { id: "detail", label: "Master-detail", maxRows: 1_000_000 },
  { id: "grouped", label: "Row grouping", maxRows: 1_000_000 },
  { id: "pivot", label: "Pivot", maxRows: 100_000 },
];

/** Frames each step waits after the reset, so the reset and the toast animation end before sampling. */
export const SETTLE_FRAMES = 30;

/** Unmeasured scroll, sort, filter, and search after a grid mounts, so cold code does not land in the first measured step. */
export async function warmUp({ driver, signal }: Pick<StepCtx, "driver" | "signal">): Promise<void> {
  await animate(signal, 600, () => {
    driver.scrollEl.scrollTop += 300;
  });
  await animate(signal, 300, () => {
    driver.scrollEl.scrollLeft += 100;
  });
  const touches: (() => void)[] = [
    () => driver.sort?.([{ columnId: "name", direction: "asc" }]),
    () => driver.sort?.([{ columnId: "score", direction: "desc" }]),
    () => driver.sort?.([]),
    () => driver.filter?.([{ columnId: "name", operator: "contains", value: "o" }]),
    () => driver.filter?.([]),
    () => driver.search?.("o"),
    () => driver.search?.(""),
  ];
  for (const touch of touches) {
    if (signal.aborted) return;
    touch();
    await pause(signal, 3);
  }
  driver.reset();
}

export const ROW_COUNTS = [10_000, 100_000, 500_000, 1_000_000] as const;
export type RowCount = (typeof ROW_COUNTS)[number];

function maxScroll(el: HTMLElement): { top: number; left: number } {
  return { top: el.scrollHeight - el.clientHeight, left: el.scrollWidth - el.clientWidth };
}

const wheel = (pxPerFrame: number, ms: number) => ({ driver, signal }: StepCtx) =>
  animate(signal, ms, () => {
    driver.scrollEl.scrollTop += pxPerFrame;
  });

const horizontal = ({ driver, signal }: StepCtx) =>
  animate(signal, 2000, (progress) => {
    const t = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
    driver.scrollEl.scrollLeft = maxScroll(driver.scrollEl).left * t;
  });

const diagonal = ({ driver, signal }: StepCtx) =>
  animate(signal, 1500, (progress) => {
    driver.scrollEl.scrollTop += 200;
    driver.scrollEl.scrollLeft = maxScroll(driver.scrollEl).left * Math.abs(Math.sin(progress * Math.PI * 2));
  });

const randomJumps = ({ driver, signal }: StepCtx) => {
  const random = createRandom(1);
  return animate(signal, 1500, () => {
    driver.scrollEl.scrollTop = maxScroll(driver.scrollEl).top * random();
  });
};

function viewportRowIds(driver: GridDriver): string[] {
  const height = driver.rowHeight();
  const first = Math.floor(driver.scrollEl.scrollTop / height);
  const count = Math.ceil(driver.scrollEl.clientHeight / height);
  const ids: string[] = [];
  for (let index = first; index < first + count; index++) {
    const row = driver.rowAt(index);
    if (row) ids.push(row.id);
  }
  return ids;
}

/** One new value per visible editable cell, taken from the row half the data away; plus the old values to restore. */
function viewportEdits(driver: GridDriver): { next: BenchCell[]; restore: BenchCell[] } {
  const height = driver.rowHeight();
  const first = Math.floor(driver.scrollEl.scrollTop / height);
  const count = Math.ceil(driver.scrollEl.clientHeight / height);
  const total = driver.rowCount();
  const next: BenchCell[] = [];
  const restore: BenchCell[] = [];
  for (let index = first; index < first + count; index++) {
    const row = driver.rowAt(index);
    const source = driver.rowAt((index + Math.floor(total / 2)) % total);
    if (!row || !source) continue;
    for (const columnId of ["name", "email", "age", "score"] as const) {
      next.push({ rowId: row.id, columnId, value: source[columnId] });
      restore.push({ rowId: row.id, columnId, value: row[columnId] });
    }
  }
  return { next, restore };
}

const SCROLL_STEPS = (kind: BenchmarkKind, prefix: string, needs: readonly Capability[], before?: (driver: GridDriver) => void): BenchmarkStep[] => [
  {
    id: `${kind}-wheel`,
    name: `${prefix}Wheel scroll`,
    kind,
    needs,
    run: async (ctx) => {
      before?.(ctx.driver);
      await wheel(120, 2000)(ctx);
    },
  },
  {
    id: `${kind}-fling`,
    name: `${prefix}Fast fling`,
    kind,
    needs,
    run: async (ctx) => {
      before?.(ctx.driver);
      await wheel(1500, 1500)(ctx);
    },
  },
];

export const STEPS: readonly BenchmarkStep[] = [
  ...SCROLL_STEPS("flat", "", []),
  {
    id: "flat-drag",
    name: "Scrollbar drag",
    kind: "flat",
    needs: [],
    run: async ({ driver, signal }) => {
      await animate(signal, 2000, (progress) => {
        driver.scrollEl.scrollTop = maxScroll(driver.scrollEl).top * progress;
      });
      await animate(signal, 1000, (progress) => {
        driver.scrollEl.scrollTop = maxScroll(driver.scrollEl).top * (1 - progress);
      });
    },
  },
  { id: "flat-jumps", name: "Random jumps", kind: "flat", needs: [], run: randomJumps },
  { id: "flat-horizontal", name: "Horizontal scroll", kind: "flat", needs: [], run: horizontal },
  { id: "flat-diagonal", name: "Diagonal scroll", kind: "flat", needs: [], run: diagonal },
  {
    id: "flat-sort-text",
    name: "Sort a text column",
    kind: "flat",
    needs: ["sort"],
    run: async (ctx) => {
      for (const sort of [{ columnId: "name", direction: "asc" }, { columnId: "name", direction: "desc" }, { columnId: "email", direction: "desc" }] as const) {
        if (ctx.signal.aborted) return;
        await ctx.measure(() => ctx.driver.sort?.([sort]));
        await wheel(400, 300)(ctx);
      }
      await ctx.measure(() => ctx.driver.sort?.([]));
    },
  },
  {
    id: "flat-sort-number",
    name: "Sort a number column",
    kind: "flat",
    needs: ["sort"],
    run: async (ctx) => {
      for (const sort of [{ columnId: "age", direction: "asc" }, { columnId: "score", direction: "desc" }, { columnId: "score", direction: "asc" }] as const) {
        if (ctx.signal.aborted) return;
        await ctx.measure(() => ctx.driver.sort?.([sort]));
        await wheel(400, 300)(ctx);
      }
      await ctx.measure(() => ctx.driver.sort?.([]));
    },
  },
  {
    id: "flat-multi-sort",
    name: "Multi-column sort",
    kind: "flat",
    needs: ["multiSort"],
    run: async (ctx) => {
      const sets = [
        [{ columnId: "role", direction: "asc" }, { columnId: "name", direction: "asc" }],
        [{ columnId: "active", direction: "desc" }, { columnId: "score", direction: "desc" }],
        [{ columnId: "role", direction: "asc" }, { columnId: "age", direction: "desc" }, { columnId: "name", direction: "asc" }],
      ] as const;
      for (const sorts of sets) {
        if (ctx.signal.aborted) return;
        await ctx.measure(() => ctx.driver.multiSort?.(sorts));
        await wheel(400, 300)(ctx);
      }
      await ctx.measure(() => ctx.driver.multiSort?.([]));
    },
  },
  {
    id: "flat-filter",
    name: "Filter",
    kind: "flat",
    needs: ["filter"],
    run: async (ctx) => {
      const sets = [
        [{ columnId: "name", operator: "contains", value: "Bold" }],
        [{ columnId: "age", operator: "gt", value: "40" }],
        [{ columnId: "email", operator: "contains", value: "99" }],
        [{ columnId: "name", operator: "contains", value: "an" }],
      ] as const;
      for (const filters of sets) {
        if (ctx.signal.aborted) return;
        await ctx.measure(() => ctx.driver.filter?.(filters));
        await wheel(400, 300)(ctx);
      }
      await ctx.measure(() => ctx.driver.filter?.([]));
    },
  },
  {
    id: "flat-sort-filter-scroll",
    name: "Sort, filter, and scroll",
    kind: "flat",
    needs: ["sort", "filter"],
    run: async ({ driver, signal, measure }) => {
      await measure(() => {
        driver.filter?.([{ columnId: "name", operator: "contains", value: "e" }]);
        driver.sort?.([{ columnId: "score", direction: "desc" }]);
      });
      await animate(signal, 1500, (progress) => {
        driver.scrollEl.scrollTop = maxScroll(driver.scrollEl).top * progress;
      });
      await measure(() => {
        driver.filter?.([]);
        driver.sort?.([]);
      });
    },
  },
  {
    id: "flat-search",
    name: "Search",
    kind: "flat",
    needs: ["search"],
    run: async ({ driver, signal, measure }) => {
      for (const query of ["b", "bo", "bol", "bold", "bo", "sw", "swi", ""]) {
        if (signal.aborted) return;
        await measure(() => driver.search?.(query));
      }
    },
  },
  {
    id: "flat-density",
    name: "Row height",
    kind: "flat",
    needs: ["setDensity"],
    run: async (ctx) => {
      for (const density of ["comfortable", "compact", "default"] as const) {
        if (ctx.signal.aborted) return;
        await ctx.measure(() => ctx.driver.setDensity?.(density));
        await wheel(600, 400)(ctx);
      }
    },
  },
  {
    id: "flat-edit",
    name: "Edit viewport cells",
    kind: "flat",
    needs: ["editCells"],
    run: async ({ driver, signal }) => {
      const { next, restore } = viewportEdits(driver);
      try {
        await animate(signal, Number.POSITIVE_INFINITY, (_, frame) => {
          const cell = next[frame];
          if (!cell) return true;
          driver.editCells?.([cell]);
        });
      } finally {
        driver.editCells?.(restore);
      }
    },
  },
  {
    id: "flat-bulk-edit",
    name: "Bulk edit viewport cells",
    kind: "flat",
    needs: ["bulkEdit"],
    run: async ({ driver, measure }) => {
      const { next, restore } = viewportEdits(driver);
      await measure(() => driver.bulkEdit?.(next));
      await measure(() => driver.bulkEdit?.(restore));
    },
  },
  {
    id: "flat-undo-redo",
    name: "Undo and redo",
    kind: "flat",
    needs: ["editCells", "undo", "redo"],
    run: async ({ driver, signal, measure }) => {
      const { next } = viewportEdits(driver);
      const batches = 10;
      for (let i = 0; i < batches && !signal.aborted; i++) driver.editCells?.(next.slice(i * 4, i * 4 + 4));
      await pause(signal, 2);
      for (let i = 0; i < batches && !signal.aborted; i++) await measure(() => driver.undo?.());
      for (let i = 0; i < batches && !signal.aborted; i++) await measure(() => driver.redo?.());
      for (let i = 0; i < batches && !signal.aborted; i++) driver.undo?.();
    },
  },
  {
    id: "flat-select-all",
    name: "Select all and scroll",
    kind: "flat",
    needs: ["selectAll"],
    run: async (ctx) => {
      await ctx.measure(() => ctx.driver.selectAll?.());
      await wheel(800, 1000)(ctx);
    },
  },
  {
    id: "flat-ranges",
    name: "Select ranges and scroll",
    kind: "flat",
    needs: ["selectRange"],
    run: async (ctx) => {
      const { driver, measure, signal } = ctx;
      const ids = viewportRowIds(driver);
      const columns = ["name", "email", "age", "score"];
      for (let i = 0; i + 1 < ids.length && i < 8 && !signal.aborted; i += 2) {
        const from = { rowId: ids[i] ?? "", columnId: columns[i % 4] ?? "name" };
        const to = { rowId: ids[i + 1] ?? "", columnId: columns[(i + 2) % 4] ?? "score" };
        await measure(() => driver.selectRange?.(from, to, i > 0));
      }
      const far = driver.rowAt(Math.min(driver.rowCount() - 1, 50_000));
      if (far && ids[0]) await measure(() => driver.selectRange?.({ rowId: ids[0] ?? "", columnId: "name" }, { rowId: far.id, columnId: "score" }, false));
      await wheel(600, 800)(ctx);
    },
  },
  ...SCROLL_STEPS("pinned", "Pinned: ", ["pinColumns"], (driver) => driver.pinColumns?.(true)),
  {
    id: "pinned-horizontal",
    name: "Pinned: Horizontal scroll",
    kind: "pinned",
    needs: ["pinColumns"],
    run: async (ctx) => {
      ctx.driver.pinColumns?.(true);
      await horizontal(ctx);
    },
  },
  {
    id: "pinned-diagonal",
    name: "Pinned: Diagonal scroll",
    kind: "pinned",
    needs: ["pinColumns"],
    run: async (ctx) => {
      ctx.driver.pinColumns?.(true);
      await diagonal(ctx);
    },
  },
  {
    id: "heights-switch",
    name: "Switch height modes",
    kind: "heights",
    needs: ["setRowHeights"],
    run: async ({ driver, signal, measure }) => {
      for (const mode of ["variable", "auto", "fixed"] as const) {
        if (signal.aborted) return;
        await measure(() => driver.setRowHeights?.(mode));
      }
    },
  },
  ...SCROLL_STEPS("heights", "Variable heights: ", ["setRowHeights"], (driver) => driver.setRowHeights?.("variable")),
  {
    id: "heights-auto-wheel",
    name: "Auto heights: Wheel scroll",
    kind: "heights",
    needs: ["setRowHeights"],
    run: async (ctx) => {
      ctx.driver.setRowHeights?.("auto");
      await pause(ctx.signal, 2);
      await wheel(120, 2000)(ctx);
    },
  },
  {
    id: "heights-auto-jumps",
    name: "Auto heights: Random jumps",
    kind: "heights",
    needs: ["setRowHeights"],
    run: async (ctx) => {
      ctx.driver.setRowHeights?.("auto");
      await pause(ctx.signal, 2);
      await randomJumps(ctx);
    },
  },
  {
    id: "tree-expand-all",
    name: "Expand all",
    kind: "tree",
    needs: ["expandAll"],
    run: async ({ driver, measure }) => {
      await measure(() => driver.expandAll?.());
    },
  },
  {
    id: "tree-scroll",
    name: "Scroll an expanded tree",
    kind: "tree",
    needs: ["expandAll"],
    run: async (ctx) => {
      ctx.driver.expandAll?.();
      await pause(ctx.signal, 2);
      await wheel(120, 1500)(ctx);
      await wheel(1500, 1000)(ctx);
      await randomJumps(ctx);
    },
  },
  {
    id: "tree-collapse",
    name: "Collapse all and expand to depth",
    kind: "tree",
    needs: ["expandAll", "collapseAll", "expandToDepth"],
    run: async ({ driver, signal, measure }) => {
      driver.expandAll?.();
      await pause(signal, 2);
      await measure(() => driver.collapseAll?.());
      await measure(() => driver.expandToDepth?.(2));
      await measure(() => driver.expandToDepth?.(3));
      await measure(() => driver.collapseAll?.());
    },
  },
  {
    id: "tree-sort-filter",
    name: "Sort and filter a tree",
    kind: "tree",
    needs: ["expandAll", "sort", "filter"],
    run: async (ctx) => {
      ctx.driver.expandAll?.();
      await ctx.measure(() => ctx.driver.sort?.([{ columnId: "score", direction: "desc" }]));
      await wheel(400, 500)(ctx);
      await ctx.measure(() => ctx.driver.filter?.([{ columnId: "name", operator: "contains", value: "Bold" }]));
      await wheel(400, 500)(ctx);
      await ctx.measure(() => {
        ctx.driver.filter?.([]);
        ctx.driver.sort?.([]);
      });
    },
  },
  {
    id: "detail-open",
    name: "Open and close details",
    kind: "detail",
    needs: ["openDetails"],
    run: async ({ driver, measure }) => {
      const ids = viewportRowIds(driver);
      await measure(() => driver.openDetails?.(ids.slice(0, 1)));
      await measure(() => driver.openDetails?.(ids));
      await measure(() => driver.openDetails?.([]));
    },
  },
  {
    id: "detail-scroll",
    name: "Scroll with open details",
    kind: "detail",
    needs: ["openDetails"],
    run: async (ctx) => {
      const ids: string[] = [];
      const count = Math.min(ctx.driver.rowCount(), 20_000);
      for (let index = 0; index < count; index += 4) {
        const row = ctx.driver.rowAt(index);
        if (row) ids.push(row.id);
      }
      await ctx.measure(() => ctx.driver.openDetails?.(ids));
      await wheel(120, 1500)(ctx);
      await wheel(1500, 1000)(ctx);
    },
  },
  {
    id: "grouped-group",
    name: "Group, expand, and collapse",
    kind: "grouped",
    needs: ["groupBy", "expandAll", "collapseAll"],
    run: async ({ driver, measure }) => {
      await measure(() => driver.groupBy?.(["role"]));
      await measure(() => driver.expandAll?.());
      await measure(() => driver.groupBy?.(["role", "active"]));
      await measure(() => driver.expandAll?.());
      await measure(() => driver.collapseAll?.());
      await measure(() => driver.groupBy?.([]));
    },
  },
  {
    id: "grouped-scroll",
    name: "Scroll expanded groups",
    kind: "grouped",
    needs: ["groupBy", "expandAll"],
    run: async (ctx) => {
      ctx.driver.groupBy?.(["role", "active"]);
      ctx.driver.expandAll?.();
      await pause(ctx.signal, 2);
      await wheel(120, 1500)(ctx);
      await wheel(1500, 1000)(ctx);
    },
  },
  {
    id: "grouped-sort",
    name: "Sort grouped rows",
    kind: "grouped",
    needs: ["groupBy", "expandAll", "sort"],
    run: async (ctx) => {
      ctx.driver.groupBy?.(["role"]);
      ctx.driver.expandAll?.();
      await ctx.measure(() => ctx.driver.sort?.([{ columnId: "score", direction: "desc" }]));
      await wheel(400, 500)(ctx);
      await ctx.measure(() => ctx.driver.sort?.([{ columnId: "name", direction: "asc" }]));
      await wheel(400, 500)(ctx);
    },
  },
  {
    id: "pivot-toggle",
    name: "Pivot on, change, and off",
    kind: "pivot",
    needs: ["groupBy", "pivot"],
    run: async ({ driver, measure }) => {
      driver.groupBy?.(["role"]);
      await measure(() => driver.pivot?.(["active"]));
      await measure(() => driver.pivot?.(["age"]));
      await measure(() => driver.pivot?.(null));
    },
  },
  {
    id: "pivot-scroll",
    name: "Scroll a pivot",
    kind: "pivot",
    needs: ["groupBy", "pivot"],
    run: async (ctx) => {
      ctx.driver.groupBy?.(["name"]);
      ctx.driver.pivot?.(["age"]);
      await pause(ctx.signal, 2);
      await horizontal(ctx);
      await diagonal(ctx);
    },
  },
];

export function stepsOfKind(kind: BenchmarkKind): BenchmarkStep[] {
  return STEPS.filter((step) => step.kind === kind);
}
