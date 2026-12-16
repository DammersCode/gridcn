import type { KeyPress } from "./driver";
import { animate, pause } from "./sampler";
import type { BenchmarkStep, StepCtx } from "./step-helpers";

/** The usual key repeat rate of an operating system. */
export const KEYS_PER_SECOND = 30;

/** How many presses of a key held for `elapsedMs` are due: the count follows the clock, not the frame rate. */
export function keysDue(elapsedMs: number, perSecond = KEYS_PER_SECOND): number {
  return Math.floor((elapsedMs * perSecond) / 1000);
}

/** Presses `press` at {@link KEYS_PER_SECOND} for `ms`, as a held key repeats. */
export async function holdKey(ctx: StepCtx, press: KeyPress, ms: number): Promise<void> {
  let sent = 0;
  await animate(ctx.signal, ms, (progress) => {
    for (const due = keysDue(progress * ms); sent < due; sent++) ctx.driver.pressKey?.(press);
  });
}

/** Clicks the name cell of the first row, so the keys go to the grid. */
export async function focusFirstCell(ctx: StepCtx): Promise<void> {
  ctx.driver.clickCell?.(0, "name");
  await pause(ctx.signal, 2);
}

/** Opens the editor with Enter, types `text` one key at a time, and commits with Enter; each event is timed to its paint. */
export async function typeIntoCell(ctx: StepCtx, text: string): Promise<void> {
  const { driver, measure } = ctx;
  await measure(() => driver.pressKey?.({ key: "Enter" }));
  for (const char of text) {
    if (ctx.signal.aborted) return;
    await measure(() => driver.typeText?.(char));
  }
  await measure(() => driver.pressKey?.({ key: "Enter" }));
}

export const INPUT_STEPS: readonly BenchmarkStep[] = [
  {
    id: "input-hold-keys",
    name: "Hold arrow keys and PageDown",
    kind: "input",
    needs: ["clickCell", "pressKey"],
    run: async (ctx) => {
      await focusFirstCell(ctx);
      ctx.phase("ArrowDown");
      await holdKey(ctx, { key: "ArrowDown" }, 2000);
      ctx.phase("PageDown");
      await holdKey(ctx, { key: "PageDown" }, 1500);
      ctx.phase("Ctrl+End and Ctrl+Home");
      for (let i = 0; i < 3 && !ctx.signal.aborted; i++) {
        await ctx.measure(() => ctx.driver.pressKey?.({ key: "End", ctrl: true }));
        await ctx.measure(() => ctx.driver.pressKey?.({ key: "Home", ctrl: true }));
      }
    },
  },
  {
    id: "input-typing",
    name: "Type into cells",
    kind: "input",
    needs: ["clickCell", "pressKey", "typeText"],
    run: async (ctx) => {
      await focusFirstCell(ctx);
      for (let i = 0; i < 10 && !ctx.signal.aborted; i++) await typeIntoCell(ctx, `Typed ${i}`);
    },
  },
  {
    id: "input-click-edit",
    name: "Click to edit",
    kind: "input",
    needs: ["clickCell", "pressKey"],
    run: async (ctx) => {
      for (let i = 0; i < 10 && !ctx.signal.aborted; i++) {
        await ctx.measure(() => ctx.driver.clickCell?.(i, "name", true));
        ctx.driver.pressKey?.({ key: "Escape" });
        await pause(ctx.signal, 1);
      }
    },
  },
];
