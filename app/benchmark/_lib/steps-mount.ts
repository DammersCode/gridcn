import { pause } from "./sampler";
import { wheel, type BenchmarkStep } from "./step-helpers";

export const MOUNT_STEPS: readonly BenchmarkStep[] = [
  {
    id: "mount-first-rows",
    name: "Mount to first rows",
    kind: "mount",
    needs: ["mount", "unmount"],
    run: async (ctx) => {
      for (let i = 0; i < 3 && !ctx.signal.aborted; i++) {
        await ctx.driver.unmount?.();
        await pause(ctx.signal, 2);
        await ctx.measure(() => ctx.driver.mount?.());
      }
    },
  },
  {
    id: "mount-memory",
    name: "Heap size",
    kind: "mount",
    needs: ["mount", "unmount", "sort"],
    run: async (ctx) => {
      const { driver, signal } = ctx;
      ctx.phase("after mount");
      await driver.unmount?.();
      await ctx.measure(() => driver.mount?.());
      ctx.recordHeap();
      ctx.phase("after a scroll");
      await wheel(1500, 1000)(ctx);
      ctx.recordHeap();
      ctx.phase("after 5 sorts");
      for (let i = 0; i < 5 && !signal.aborted; i++) await ctx.measure(() => driver.sort?.([{ columnId: i % 2 ? "name" : "score", direction: "desc" }]));
      await ctx.measure(() => driver.sort?.([]));
      ctx.recordHeap();
      ctx.phase("after unmount");
      await ctx.measure(() => driver.unmount?.());
      ctx.recordHeap();
      await driver.mount?.();
    },
  },
];
