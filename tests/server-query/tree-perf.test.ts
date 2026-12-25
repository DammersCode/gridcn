// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type TreeDatabases, openTrees } from "./tree-engines";

/** 100,000 rows in five levels of ten children, every hundredth one named `some`. */
const ROWS = 100_000;
/**
 * The budget in same-run fetches of the flat list under the same filter. Idle, a list takes 0.2 to 7 of them. A walk over
 * the matches instead of their parents takes 14 to 35 when every row matches.
 */
const BUDGET_BASELINES = 12;
/** The same for a wide top level, where the climb itself holds 25,000 parents. */
const BUDGET_WIDE = 40;
/** The least budget, so a flat fetch of a few milliseconds leaves room for one slow moment. */
const FLOOR_MS = 60;

let databases: TreeDatabases;
beforeAll(async () => {
  databases = await openTrees();
  await databases.load(Array.from({ length: ROWS }, (_, index) => ({ id: index + 1, parent: index < 10 ? null : Math.floor(index / 10), name: index % 100 === 0 ? "some row" : "row", qty: index % 7, tenantId: 1 })));
  databases.sqlite.exec("analyze");
  await databases.pg.exec("analyze tree_items");
}, 120_000);
afterAll(async () => databases.close());

const scoped = { context: { tenantId: 1 } };
const queryOf = (name: string) => databases.harnesses.find((entry) => entry.name === name)!.items({ rowScope: true });

/** The fastest of six interleaved runs of each fetch, so both see the same load. */
async function fastestPair(list: () => Promise<unknown>, baseline: () => Promise<unknown>): Promise<{ listMs: number; baselineMs: number }> {
  let listMs = Infinity;
  let baselineMs = Infinity;
  for (let run = 0; run < 6; run++) {
    let started = performance.now();
    await list();
    listMs = Math.min(listMs, performance.now() - started);
    started = performance.now();
    await baseline();
    baselineMs = Math.min(baselineMs, performance.now() - started);
  }
  return { listMs, baselineMs };
}

describe("a filtered tree list at 100k rows", () => {
  it.for([
    ["kysely sqlite", "kysely sqlite"],
    ["kysely pg", "kysely pg"],
    ["supabase pg", "kysely pg"],
  ] as const)("answers within the budget on %s", async ([name, flat], { annotate }) => {
    for (const value of ["some", "row"]) {
      const spec = { filters: [{ columnId: "name", operator: "contains", value }] };
      for (const parentId of [null, "5"]) {
        const list = () => queryOf(name).fetchRows({ spec, tree: { parentId }, start: 0, end: 100 }, scoped);
        const baseline = () => queryOf(flat).fetchRows({ spec, start: 0, end: 100 }, scoped);
        const answer = await list();
        expect([answer.rows.length, answer.totalRowCount, answer.rows.every((entry) => entry.childCount === 10)]).toEqual([10, 10, true]);
        const { listMs, baselineMs } = await fastestPair(list, baseline);
        const budget = Math.max(FLOOR_MS, BUDGET_BASELINES * baselineMs);
        await annotate(`tree filter ${name}, "${value}", parent ${parentId}: ${listMs.toFixed(1)} ms, budget ${budget.toFixed(0)} ms; flat ${baselineMs.toFixed(1)} ms`);
        expect(listMs).toBeLessThan(budget);
      }
    }
  });

  // Half of the children match, so PostgreSQL expects millions of rows from the climb. Without a hash it scans them for each of the 50,000 parents, which takes a minute.
  it.for(["drizzle pg", "supabase pg", "drizzle sqlite"])("answers a wide top level whose parents hold the matches within the budget on %s", { timeout: 60_000 }, async (name, { annotate }) => {
    await loadWide();
    const spec = { filters: [{ columnId: "name", operator: "contains", value: "hit" }] };
    const list = () => queryOf(name).fetchRows({ spec, tree: { parentId: null }, start: 0, end: 100 }, scoped);
    const answer = await list();
    expect([answer.rows.length, answer.totalRowCount]).toEqual([100, ROWS / 4]);
    const flat = name.endsWith("pg") ? "kysely pg" : "kysely sqlite";
    const { listMs, baselineMs } = await fastestPair(list, () => queryOf(flat).fetchRows({ spec, start: 0, end: 100 }, scoped));
    const budget = Math.max(FLOOR_MS, BUDGET_WIDE * baselineMs);
    await annotate(`wide tree filter ${name}: ${listMs.toFixed(1)} ms, budget ${budget.toFixed(0)} ms; flat ${baselineMs.toFixed(1)} ms`);
    expect(listMs).toBeLessThan(budget);
  });
});

let wide = false;
/** 50,000 top-level rows with one child each; every second child is named `hit`. */
async function loadWide(): Promise<void> {
  if (wide) return;
  wide = true;
  const half = ROWS / 2;
  await databases.load(Array.from({ length: ROWS }, (_, index) => ({ id: index + 1, parent: index < half ? null : index - half + 1, name: index >= half && index % 2 === 0 ? "hit" : "miss", qty: 0, tenantId: 1 })));
  databases.sqlite.exec("analyze");
  await databases.pg.exec("analyze tree_items");
}
