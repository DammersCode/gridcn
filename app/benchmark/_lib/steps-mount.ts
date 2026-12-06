import { pause } from "./sampler";
import type { BenchmarkStep } from "./step-helpers";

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
];
