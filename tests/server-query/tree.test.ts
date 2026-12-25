// @vitest-environment node
import * as fc from "fast-check";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { QueryError } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { type DocRow, type TreeAnswer, type TreeDatabases, type TreeHarness, type TreeRow, openTrees } from "./tree-engines";

const row = (id: number, parent: number | null, name: string, qty: number, tenantId = 1): TreeRow => ({ id, parent, name, qty, tenantId });
const ITEMS: TreeRow[] = [
  row(1, null, "alpha", 3),
  row(2, 1, "beta", 2),
  row(3, 1, "gamma", 9),
  row(4, 2, "needle one", 1),
  row(5, null, "delta", 1),
  row(6, 5, "epsilon", 4),
  row(7, 1, "needle two", 5),
  // A cycle that no top-level row reaches, with a match that hangs below it.
  row(10, 11, "loop a", 1),
  row(11, 10, "loop b", 2),
  row(12, 10, "needle loop", 3),
  // A parent id that no row has.
  row(20, 999, "needle orphan", 1),
  // Tenant 2: its own tree, a match below a row of tenant 1, and a row of tenant 1 below a row of tenant 2.
  row(30, null, "other", 1, 2),
  row(31, 30, "needle other", 1, 2),
  row(32, 5, "needle secret", 1, 2),
  row(33, 30, "needle lost", 1),
  // A row of tenant 2 between a top-level row of tenant 1 and its match.
  row(40, null, "bridge top", 1),
  row(41, 40, "bridge", 1, 2),
  row(42, 41, "needle bridged", 1),
];
const DOCS: DocRow[] = [
  { k: "a", parent: null, name: "a" },
  { k: "blank", parent: "", name: "a blank parent id is the top level" },
  { k: "x' or 1=1 --", parent: "a", name: "quote" },
  { k: "leaf", parent: "x' or 1=1 --", name: "needle" },
  { k: "A", parent: "a", name: "case" },
];

let databases: TreeDatabases;
beforeAll(async () => {
  databases = await openTrees();
}, 60_000);
afterAll(async () => databases.close());

const NAMES = ["drizzle sqlite", "kysely sqlite", "prisma sqlite", "drizzle pg", "kysely pg", "prisma pg", "supabase pg"];
const FILTERING = NAMES.filter((name) => !name.startsWith("prisma"));
const harness = (name: string): TreeHarness => databases.harnesses.find((entry) => entry.name === name)!;

const byId = { columnId: "id", direction: "asc" };
const needle = { filters: [{ columnId: "name", operator: "contains", value: "needle" }] };
const ask = (parentId: unknown, spec: Record<string, unknown> = {}, range: Record<string, unknown> = { start: 0, end: 100 }) => ({ spec: { sorts: [byId], filters: [], ...spec }, tree: { parentId }, ...range });
/** Each row as `[id, childCount]`. */
const shape = (answer: TreeAnswer) => answer.rows.map((entry) => [entry["id"], entry.childCount]);

describe.each(NAMES)("tree requests on %s", (name) => {
  beforeEach(async () => databases.load(ITEMS, DOCS));

  it("answers the top-level rows with their child counts and the count of the list", async () => {
    const answer = await harness(name).items({ rowScope: true }).fetchRows(ask(null), { context: { tenantId: 1 } });
    expect(shape(answer)).toEqual([[1, 3], [5, 1], [40, 0]]);
    expect(answer.totalRowCount).toBe(3);
    expect(answer.rows[0]).toEqual({ id: 1, parentId: null, name: "alpha", qty: 3, childCount: 3 });
  });

  it("answers the children of one parent, and an empty list for an unknown or impossible parent", async () => {
    const query = harness(name).items();
    expect(shape(await query.fetchRows(ask("1")))).toEqual([[2, 1], [3, 0], [7, 0]]);
    for (const unknown of ["424242", "3", "not a number", "1.5", "9".repeat(1024)]) expect(await query.fetchRows(ask(unknown))).toEqual({ rows: [], totalRowCount: 0 });
  });

  it("sorts and pages inside one list", async () => {
    const query = harness(name).items();
    const sorts = [{ columnId: "qty", direction: "desc" }];
    expect(shape(await query.fetchRows(ask("1", { sorts })))).toEqual([[3, 0], [7, 0], [2, 1]]);
    const second = await query.fetchRows(ask("1", { sorts }, { page: 2, pageSize: 2 }));
    expect([shape(second), second.totalRowCount]).toEqual([[[2, 1]], 3]);
    const block = await query.fetchRows(ask("1", { sorts }, { start: 2, end: 4 }));
    expect([shape(block), block.totalRowCount]).toEqual([[[2, 1]], 3]);
    const uncounted = await harness(name).items({ rowCount: "none" }).fetchRows(ask("1", {}, { start: 0, end: 2 }));
    expect([shape(uncounted), uncounted.hasMore, "totalRowCount" in uncounted]).toEqual([[[2, 1], [3, 0]], true, false]);
  });

  it("keeps the other tenant out of every list and every child count", async () => {
    const query = harness(name).items({ rowScope: true });
    expect(shape(await query.fetchRows(ask("5"), { context: { tenantId: 1 } }))).toEqual([[6, 0]]);
    expect(shape(await query.fetchRows(ask("1"), { context: { tenantId: 2 } }))).toEqual([]);
    expect(shape(await query.fetchRows(ask(null), { context: { tenantId: 2 } }))).toEqual([[30, 1]]);
  });

  it("reads text ids as bound values, with a blank parent id as the top level", async () => {
    const query = harness(name).docs();
    const list = async (parentId: string | null) => (await query.fetchRows({ spec: { sorts: [{ columnId: "k", direction: "asc" }] }, tree: { parentId }, start: 0, end: 100 })).rows.map((entry) => [entry["k"], entry.childCount]);
    expect(await list(null)).toEqual([["a", 2], ["blank", 0]]);
    expect(new Map((await list("a")) as [string, number][])).toEqual(new Map([["A", 0], ["x' or 1=1 --", 1]]));
    expect(await list("x' or 1=1 --")).toEqual([["leaf", 0]]);
    expect(await list("y".repeat(1024))).toEqual([]);
  });

  it("counts the children of a full page of 1,000 parents", async () => {
    const parents = Array.from({ length: 1000 }, (_, index) => row(index + 1, null, "p", 0));
    await databases.load([...parents, ...parents.map(({ id }) => row(id + 5000, id, "c", 0))]);
    const answer = await harness(name).items({ rowScope: true }).fetchRows(ask(null, {}, { start: 0, end: 1000 }), { context: { tenantId: 1 } });
    expect(answer.rows).toHaveLength(1000);
    expect(answer.rows.every((entry) => entry.childCount === 1)).toBe(true);
  });
});

describe.each(FILTERING)("a filtered tree on %s", (name) => {
  beforeEach(async () => databases.load(ITEMS, DOCS));
  const scoped = { context: { tenantId: 1 } };

  it("keeps the parents of a match at every level, and counts only the children that match or hold a match", async () => {
    const query = harness(name).items({ rowScope: true });
    for (const spec of [needle, { searchText: "needle" }]) {
      const roots = await query.fetchRows(ask(null, spec), scoped);
      expect([shape(roots), roots.totalRowCount]).toEqual([[[1, 2]], 1]);
      expect(shape(await query.fetchRows(ask("1", spec), scoped))).toEqual([[2, 1], [7, 0]]);
      expect(shape(await query.fetchRows(ask("2", spec), scoped))).toEqual([[4, 0]]);
    }
  });

  it("turns a parent into a leaf when the filter removes its children", async () => {
    const filters = [{ columnId: "name", operator: "equals", value: "alpha" }];
    expect(shape(await harness(name).items().fetchRows(ask(null, { filters })))).toEqual([[1, 0]]);
  });

  it("ends the walk on a cycle and answers each row of it once", async () => {
    const query = harness(name).items();
    expect(shape(await query.fetchRows(ask("10", needle)))).toEqual([[11, 1], [12, 0]]);
    expect(shape(await query.fetchRows(ask("11", needle)))).toEqual([[10, 2]]);
  });

  it("keeps no row for a match of another tenant, and climbs no row of another tenant", async () => {
    const query = harness(name).items({ rowScope: true });
    // 32 of tenant 2 matches below 5, 33 of tenant 1 matches below 30 of tenant 2, and 42 reaches 40 through tenant 2 only.
    expect(shape(await query.fetchRows(ask(null, needle), scoped))).toEqual([[1, 2]]);
    expect(shape(await query.fetchRows(ask(null, needle), { context: { tenantId: 2 } }))).toEqual([[30, 1]]);
    // Without a scope both rows count.
    expect(shape(await harness(name).items().fetchRows(ask(null, needle)))).toEqual([[1, 2], [5, 1], [30, 2], [40, 1]]);
  });

  it("holds a match at the end of a chain of 5,000 levels", async () => {
    await databases.load(Array.from({ length: 5000 }, (_, index) => row(index + 1, index === 0 ? null : index, index === 4999 ? "needle" : "link", 0)));
    const query = harness(name).items();
    const roots = await query.fetchRows(ask(null, needle));
    expect([shape(roots), roots.totalRowCount]).toEqual([[[1, 1]], 1]);
    expect(shape(await query.fetchRows(ask("4999", needle)))).toEqual([[5000, 0]]);
  });

  it("answers every list as a walk over the rows in memory does", async () => {
    const node = fc.record({ parent: fc.option(fc.integer({ min: 1, max: 14 }), { freq: 3 }), hit: fc.boolean(), tenantId: fc.constantFrom(1, 1, 1, 2) });
    await fc.assert(
      fc.asyncProperty(fc.array(node, { minLength: 1, maxLength: 12 }), async (nodes) => {
        const rows = nodes.map(({ parent, hit, tenantId }, index) => row(index + 1, parent, hit ? "needle" : "plain", 0, tenantId));
        await databases.load(rows);
        const query = harness(name).items({ rowScope: true });
        for (const parentId of [null, ...rows.map(({ id }) => id)]) {
          expect(shape(await query.fetchRows(ask(parentId === null ? null : String(parentId), needle), scoped))).toEqual(expectedList(rows.filter(({ tenantId }) => tenantId === 1), parentId));
        }
      }),
      { numRuns: 25 },
    );
  });
});

/** The rows of one list that match or reach a match by a walk down, with the kept children of each. */
function expectedList(rows: readonly TreeRow[], parentId: number | null): [number, number][] {
  const childrenOf = (id: number | null) => rows.filter(({ parent }) => parent === id);
  const holds = (start: TreeRow): boolean => {
    const seen = new Set<number>();
    const queue = [start];
    for (const next of queue) {
      if (next.name === "needle") return true;
      if (seen.has(next.id)) continue;
      seen.add(next.id);
      queue.push(...childrenOf(next.id));
    }
    return false;
  };
  return childrenOf(parentId).filter(holds).map(({ id }) => [id, childrenOf(id).filter(holds).length]);
}

describe.each(["prisma sqlite", "prisma pg"])("%s cannot filter a tree", (name) => {
  it("refuses a filter and a search, and answers a filter without a value", async () => {
    await databases.load(ITEMS);
    const query = harness(name).items();
    for (const spec of [needle, { searchText: "needle" }]) await expect(query.fetchRows(ask(null, spec))).rejects.toMatchObject({ code: "unsupported", path: ["tree"] });
    expect(shape(await query.fetchRows(ask("5", { filters: [{ columnId: "name", operator: "contains", value: "" }] })))).toEqual([[6, 0], [32, 0]]);
    await expect(query.fetchRows(ask(null, needle))).rejects.toBeInstanceOf(QueryError);
  });
});
