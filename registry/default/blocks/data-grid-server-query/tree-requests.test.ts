import { describe, expect, it } from "vitest";
import { type ColumnSpec, defineColumnMap } from "./column-map";
import { type AdapterCapabilities, type QueryExecutor, createGridQuery } from "./create-grid-query";
import { QueryError } from "./errors";
import { parseQuery } from "./parse-query";
import type { GroupsPlan, Predicate } from "./plan";
import { sqlCapabilities } from "./render-sql";

const SPECS = {
  id: { type: "number", numeric: "int8", primaryKey: true },
  parentId: { type: "number", numeric: "int8", parentKey: true },
  name: { type: "text", searchable: true },
} satisfies Record<string, ColumnSpec>;
const columns = defineColumnMap(SPECS);
const capabilities: AdapterCapabilities = { ...sqlCapabilities("pg"), treeFilter: true };
const filters = [{ columnId: "name", operator: "contains", value: "x" }];

type ParseOptions = Partial<Parameters<typeof parseQuery<"page">>[1]>;
const parse = (extra: Record<string, unknown>, options: ParseOptions = {}) => parseQuery({ spec: {}, start: 0, end: 10, ...extra }, { columns, request: "page", capabilities, ...options });
const refusal = (extra: Record<string, unknown>, options?: ParseOptions): string => {
  try {
    parse(extra, options);
  } catch (error) {
    if (error instanceof QueryError) return `${error.code} at ${error.path.join(".")}`;
    throw error;
  }
  return "answered";
};

describe("defineColumnMap with parentKey", () => {
  const define = (specs: Record<string, ColumnSpec>, tieBreaker?: string[]) => () => defineColumnMap(specs, tieBreaker ? { tieBreaker } : {});
  const id: ColumnSpec = { type: "number", numeric: "int4", primaryKey: true };
  const parent: ColumnSpec = { type: "number", numeric: "int4", parentKey: true };

  it("takes a parent key of the primary key's type, text and select alike", () => {
    expect(define({ id, parent })).not.toThrow();
    expect(define({ id: { type: "text", primaryKey: true }, parent: { type: "select", parentKey: true } })).not.toThrow();
  });

  it.each([
    ["two parent keys", define({ id, parent, other: parent }), "at most one parentKey"],
    ["the primary key itself", define({ id: { ...id, parentKey: true } }), 'column "id" sets `parentKey` and needs another column with `primaryKey`'],
    ["a tie-breaker in place of a primary key", define({ id: { type: "number", numeric: "int4" }, parent }, ["id"]), "needs another column with `primaryKey`"],
    ["a date primary key", define({ id: { type: "date", primaryKey: true }, parent: { type: "date", parentKey: true } }), "needs a number or text `primaryKey`"],
    ["another number type", define({ id, parent: { ...parent, numeric: "int8" } }), "needs the type, `numeric`, and `native` of the primary key"],
    ["text beside a number key", define({ id, parent: { type: "text", parentKey: true } }), "needs the type"],
    ["a checkbox beside a text key", define({ id: { type: "text", primaryKey: true }, parent: { type: "checkbox", parentKey: true } }), "needs the type"],
    ["uuid beside text", define({ id: { type: "text", native: "uuid", primaryKey: true }, parent: { type: "text", parentKey: true } }), "needs the type"],
    ["a column id that the child count takes", define({ id, parent, childCount: { type: "number", numeric: "int4" } }), 'column "childCount" has the name of the child count'],
  ])("refuses %s", (_label, run, message) => {
    expect(run).toThrow(message);
  });

  it("leaves the id childCount free without a parent key", () => {
    expect(define({ id, childCount: { type: "number", numeric: "int4" } })).not.toThrow();
  });
});

describe("parsing a tree request", () => {
  it.each([
    [{ tree: "r1" }, "invalid-request at tree"],
    [{ tree: {} }, "invalid-request at tree"],
    [{ tree: { parentId: 7 } }, "invalid-value at tree.parentId"],
    [{ tree: { parentId: { id: "1" } } }, "invalid-value at tree.parentId"],
    [{ tree: { parentId: "" } }, "invalid-value at tree.parentId"],
    [{ tree: { parentId: "1".repeat(1025) } }, "invalid-value at tree.parentId"],
    [{ tree: { parentId: "1".repeat(1024) } }, "answered"],
    [{ tree: { parentId: null } }, "answered"],
    [{ tree: null }, "answered"],
    [{ tree: { parentId: "1" }, spec: { groupBy: ["name"] } }, "invalid-request at tree"],
    [{ tree: { parentId: "1" }, spec: { groupBy: [] } }, "answered"],
    [{ tree: { parentId: "1" }, childKind: "rows" }, "invalid-request at childKind"],
  ])("%j: %s", (extra, outcome) => {
    expect(refusal(extra)).toBe(outcome);
  });

  it.each([
    ["NUL", "a\0b"],
    ["a lone surrogate", "a\ud800"],
  ])("reads a text id with %s, which no database text holds, as an unknown parent", (_label, parentId) => {
    const text = defineColumnMap({ id: { type: "text", primaryKey: true }, parentId: { type: "text", parentKey: true }, name: { type: "text", searchable: true } });
    expect(parse({ tree: { parentId } }, { columns: text }).where).toEqual({ t: "false" });
    expect(parse({ tree: { parentId: "a\u{1F600}" } }, { columns: text }).where).toMatchObject({ t: "leaf" });
  });

  it("refuses a tree without parentKey, on a cursor factory, and on an adapter that counts no groups", () => {
    const tree = { tree: { parentId: null } };
    const { parentKey: _parentKey, ...plain } = SPECS.parentId;
    expect(refusal(tree, { columns: defineColumnMap({ ...SPECS, parentId: plain }) })).toBe("unsupported at tree");
    expect(refusal(tree, { paging: "cursor" })).toBe("unsupported at tree");
    expect(refusal(tree, { capabilities: { ...capabilities, groupBy: false } })).toBe("unsupported at tree");
  });

  it("refuses a filter or a search of a tree unless the adapter has treeFilter", () => {
    const off = { capabilities: { ...capabilities, treeFilter: undefined } };
    for (const spec of [{ filters }, { searchText: "x" }]) {
      expect(refusal({ tree: { parentId: null }, spec }, off)).toBe("unsupported at tree");
      expect(refusal({ tree: { parentId: null }, spec })).toBe("answered");
    }
    expect(refusal({ tree: { parentId: null } }, off)).toBe("answered");
    // The same filter on flat rows needs no walk.
    expect(refusal({ spec: { filters } }, off)).toBe("answered");
  });
});

describe("a rows request without a tree", () => {
  it("starts no count when selectRows refuses synchronously", async () => {
    let counted = 0;
    const refuse = (): never => {
      throw new QueryError("unsupported", ["name"]);
    };
    // a partial executor: a rows request calls these two only
    const executor = { capabilities: { ...capabilities, pivot: false }, selectRows: refuse, countRows: () => Promise.resolve(++counted) } as unknown as QueryExecutor<Predicate, unknown>;
    await expect(createGridQuery({ columns, executor }).fetchRows({ start: 0, end: 10 })).rejects.toMatchObject({ code: "unsupported" });
    expect(counted).toBe(0);
  });
});

describe("the child counts of a tree answer", () => {
  type Group = { key: unknown; count: unknown };
  function counting(specs: Record<string, ColumnSpec>, ids: unknown[], groups: Group[], extra: Partial<AdapterCapabilities> = {}) {
    const plans: GroupsPlan[] = [];
    // a partial executor: a tree request calls these three only
    const executor = {
      capabilities: { ...capabilities, pivot: false, ...extra },
      selectRows: () => Promise.resolve(ids.map((id) => ({ id }))),
      countRows: () => Promise.resolve(ids.length),
      selectGroups: (plan: GroupsPlan) => {
        plans.push(plan);
        return Promise.resolve(groups.map((group) => ({ ...group, childCount: null, aggregates: {} })));
      },
    } as unknown as QueryExecutor<Predicate, unknown>;
    const query = createGridQuery<{ id: unknown; childCount: number }>({ columns: defineColumnMap(specs), executor });
    return { plans, counts: async () => (await query.fetchRows({ tree: { parentId: null }, start: 0, end: 100 }) as { rows: { childCount: number }[] }).rows.map((row) => row.childCount) };
  }
  const idsOf = (plan: GroupsPlan): number => {
    const items = plan.where.t === "and" ? plan.where.items : [plan.where];
    return items.reduce((sum, item) => sum + (item.t === "leaf" && item.test.k === "ids" ? item.test.values.length : 0), 0);
  };

  it("match an id to its parent value in every form a driver returns", async () => {
    expect(await counting(SPECS, [1, 2n, "9007199254740993"], [{ key: "1", count: "4" }, { key: 2, count: 5n }, { key: 9007199254740993n, count: 6 }]).counts()).toEqual([4, 5, 6]);
    const decimal = { id: { type: "number", numeric: "decimal", primaryKey: true }, parentId: { type: "number", numeric: "decimal", scale: 2, parentKey: true }, name: { type: "text", searchable: true } } satisfies Record<string, ColumnSpec>;
    expect(await counting(decimal, ["1", "2.5"], [{ key: "1.00", count: 3 }, { key: "2.50", count: 1 }]).counts()).toEqual([3, 1]);
  });

  it("ask for at most half of maxBoundIds in one query, and for nothing on an empty page", async () => {
    const small = counting(SPECS, [1, 2, 3, 4, 5], [], { maxBoundIds: 4 });
    expect(await small.counts()).toEqual([0, 0, 0, 0, 0]);
    expect(small.plans.map(idsOf)).toEqual([2, 2, 1]);
    const empty = counting(SPECS, [], []);
    expect(await empty.counts()).toEqual([]);
    expect(empty.plans).toEqual([]);
  });
});
