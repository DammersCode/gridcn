import { vi, describe, expect, it } from "vitest";
import { planBlockMove, planShiftMove, type RowMovePlan } from "./plan-row-moves";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const MAX_ROWS = 7;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const subsets = (n: number) => range(1 << n).map((mask) => range(n).filter((i) => (mask & (1 << i)) !== 0));

/** The view after the plan, as the old view index at each new position. */
function applied(count: number, plan: RowMovePlan): number[] {
  const after = new Array<number>(count).fill(-1);
  plan.newIndexOf.forEach((to, from) => {
    if (after[to] !== -1) throw new Error(`rows ${after[to]} and ${from} both land on ${to}`);
    after[to] = from;
  });
  return after;
}

function expectPlan(count: number, plan: RowMovePlan | null, model: number[] | null, label: string) {
  const unchanged = model?.every((row, index) => row === index) ?? true;
  if (!model || unchanged) return expect(plan, label).toBeNull();
  if (!plan) throw new Error(`${label}: no plan`);
  expect(applied(count, plan), label).toEqual(model);
  expect(plan.sources.map((source) => plan.newIndexOf[source]), label).toEqual([...plan.targets]);
}

describe(`row move plans (every row subset of up to ${MAX_ROWS} rows, every target and delta)`, () => {
  it("a block move is the permutation that takes the rows out and puts them back in order at `to`", () => {
    let plans = 0;
    for (let count = 0; count <= MAX_ROWS; count++) {
      for (const sources of subsets(count)) {
        const rest = range(count).filter((row) => !sources.includes(row));
        // reversed with a repeat: the plan reads the rows as a set
        const asGiven = [...sources].reverse().concat(sources.slice(0, 1));
        for (let to = -1; to <= count + 1; to++) {
          const fits = sources.length > 0 && to >= 0 && to + sources.length <= count;
          const plan = planBlockMove(count, asGiven, to);
          expectPlan(count, plan, fits ? [...rest.slice(0, to), ...sources, ...rest.slice(to)] : null, `${count} rows, move ${sources} to ${to}`);
          if (plan) plans++;
        }
      }
    }
    // per row count n: C(n, k) * (n - k + 1) placements summed over k, less the n * (n + 1) / 2 blocks that already sit at `to`
    expect(plans).toBe(988 - 84);
  });

  it("a shift moves every row by delta, keeps the other rows in order, and stays put when a row would leave the grid", () => {
    let plans = 0;
    for (let count = 0; count <= MAX_ROWS; count++) {
      for (const sources of subsets(count)) {
        for (let delta = -count - 1; delta <= count + 1; delta++) {
          const targets = sources.map((source) => source + delta);
          const fits = sources.length > 0 && delta !== 0 && targets.every((target) => target >= 0 && target < count);
          let model: number[] | null = null;
          if (fits) {
            const rest = range(count).filter((row) => !sources.includes(row));
            model = range(count).map((slot) => (targets.includes(slot) ? slot - delta : -1));
            for (let slot = 0; slot < count; slot++) if (model[slot] === -1) model[slot] = rest.shift() ?? -1;
          }
          const plan = planShiftMove(count, sources, delta);
          expectPlan(count, plan, model, `${count} rows, shift ${sources} by ${delta}`);
          if (plan) plans++;
        }
      }
    }
    // a subset with lowest row a and highest row b has a + (n - 1 - b) deltas that keep it inside the grid
    expect(plans).toBe(2 + 8 + 22 + 52 + 114 + 240);
  });

  it("rejects a row outside the grid and a fractional row, target, or delta", () => {
    expect(planBlockMove(3, [0, 3], 1)).toBeNull();
    expect(planBlockMove(3, [-1], 1)).toBeNull();
    expect(planBlockMove(3, [0.5], 1)).toBeNull();
    expect(planBlockMove(3, [0], 1.5)).toBeNull();
    expect(planShiftMove(3, [0], 0.5)).toBeNull();
  });
});
