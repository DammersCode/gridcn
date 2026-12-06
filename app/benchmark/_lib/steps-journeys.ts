import { pause } from "./sampler";
import { backgroundFeed, feed } from "./steps-live";
import { focusFirstCell, typeIntoCell } from "./steps-input";
import { wheel, type BenchmarkStep } from "./step-helpers";

/** A block of `rows` by 4 tab-separated cells for the name, email, age, and score columns. */
export function pasteBlock(rows: number): string {
  return Array.from({ length: rows }, (_, i) => `Pasted ${i}\tpasted${i}@example.com\t${20 + (i % 40)}\t${i % 100}`).join("\n");
}

export const JOURNEY_STEPS: readonly BenchmarkStep[] = [
  {
    id: "journey-finance",
    name: "Live finance",
    kind: "journey",
    needs: ["sort", "filter", "stream", "clickCell", "pressKey", "typeText"],
    run: async (ctx) => {
      const { driver, measure, signal } = ctx;
      ctx.phase("sort and filter");
      await measure(() => {
        driver.sort?.([{ columnId: "score", direction: "desc" }]);
        driver.filter?.([{ columnId: "role", operator: "equals", value: "Manager" }]);
      });
      ctx.phase("feed");
      await feed(ctx, 2000, "defer");
      ctx.phase("feed and scroll");
      await feed(ctx, 2000, "defer", 120);
      ctx.phase("feed and typing");
      driver.scrollEl.scrollTop = 0;
      await pause(signal, 2);
      await focusFirstCell(ctx);
      const stop = backgroundFeed(ctx, "defer");
      try {
        for (let i = 0; i < 3 && !signal.aborted; i++) await typeIntoCell(ctx, `Order ${i}`);
      } finally {
        await stop();
      }
      ctx.phase("feed with re-sort");
      await feed(ctx, 2000, "frame", 120);
    },
  },
  {
    id: "journey-editor",
    name: "Editor session",
    kind: "journey",
    needs: ["clickCell", "pressKey", "typeText", "paste", "undo", "redo"],
    run: async (ctx) => {
      const { driver, measure, signal } = ctx;
      ctx.phase("type 10 cells");
      await focusFirstCell(ctx);
      for (let i = 0; i < 10 && !signal.aborted; i++) await typeIntoCell(ctx, `Edit ${i}`);
      ctx.phase("edit and Tab to the next cell");
      for (let row = 10; row < 15 && !signal.aborted; row++) {
        driver.clickCell?.(row, "name");
        await pause(signal, 1);
        for (let cell = 0; cell < 2 && !signal.aborted; cell++) {
          await measure(() => driver.pressKey?.({ key: "Enter" }));
          await measure(() => driver.typeText?.("7"));
          await measure(() => driver.pressKey?.({ key: "Tab" }));
        }
      }
      ctx.phase("paste 50 by 4 cells");
      driver.clickCell?.(0, "name");
      await pause(signal, 2);
      for (let i = 0; i < 3 && !signal.aborted; i++) await measure(() => driver.paste?.(pasteBlock(50)));
      ctx.phase("undo 20 edits");
      for (let i = 0; i < 20 && !signal.aborted; i++) await measure(() => driver.undo?.());
      ctx.phase("redo 20 edits");
      for (let i = 0; i < 20 && !signal.aborted; i++) await measure(() => driver.redo?.());
      ctx.phase("scroll after the edits");
      await wheel(120, 1500)(ctx);
    },
  },
];
