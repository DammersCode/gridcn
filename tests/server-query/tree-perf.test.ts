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
        const budget = Math.max(FLOOR_MS, BUDGET_BASELINES * baselineMs);
        await annotate(`tree filter ${name}, "${value}", parent ${parentId}: ${listMs.toFixed(1)} ms, budget ${budget.toFixed(0)} ms; flat ${baselineMs.toFixed(1)} ms`);
        expect(listMs).toBeLessThan(budget);
      }
    }
  });
});
