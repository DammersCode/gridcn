import { afterEach, describe, expect, it, vi } from "vitest";
import { defineColumnMap } from "./data-grid-server-query";
import { createGridQuery, type QueryExecutor } from "./data-grid-server-query-sdk";

const columns = defineColumnMap({
  id: { type: "number", numeric: "int8", primaryKey: true },
  name: { type: "text", filter: true, sort: true },
  qty: { type: "number", numeric: "int4", aggregate: "sum" },
  tenant: { type: "number", numeric: "int4", serverOnly: true },
});

function spyExecutor() {
  const reads: string[] = [];
  const read = <T>(name: string, answer: T) => async () => {
    reads.push(name);
    return answer;
  };
  const executor: QueryExecutor<unknown, unknown> = {
    capabilities: { caseInsensitiveText: "native", likeEscape: true, literalAsterisk: true, nullsLast: "native", aggregates: true, groupBy: true, localDayGrouping: true },
    selectRows: read("selectRows", []),
    countRows: read("countRows", 0),
    selectValues: read("selectValues", []),
    aggregate: read("aggregate", {}),
    selectGroups: read("selectGroups", []),
    countGroups: read("countGroups", 0),
    where: (plan) => {
      reads.push("where");
      return plan.where;
    },
    orderBy: () => {
      reads.push("orderBy");
      return null;
    },
  };
  return { executor, reads };
}

const spec = { sorts: [], filters: [], searchText: "" };
const change = { ops: [{ type: "update", rowId: "1", row: {}, prev: {}, cells: [{ columnId: "name", value: "X", prev: "Y" }] }], source: "edit" };
const context = { context: { tenant: 7 } };
const entries: [string, (query: ReturnType<typeof makeQuery>["query"], apply: never) => unknown][] = [
  ["fetchRows", (q) => q.fetchRows({ spec, start: 0, end: 10 }, context)],
  ["filterValues", (q) => q.filterValues({ columnId: "name", query: "" }, context)],
  ["aggregates", (q) => q.aggregates({ spec, columnIds: ["qty"] }, context)],
  ["parse", (q) => q.parse({ spec, start: 0, end: 10 }, context)],
  ["validateChange", (q) => q.validateChange(change, context)],
  ["save", (q, apply) => q.save(apply)(change, context)],
  ["selection", (q) => q.selection({ selection: { mode: "allMatching", excludedIds: [] }, spec }, context)],
  ["selectionPlan", (q) => q.selectionPlan({ selection: { mode: "allMatching", excludedIds: [] }, spec }, context)],
  ["parseImportRows", (q) => q.parseImportRows({ rows: [] }, context)],
];

function makeQuery(rowScope: (ctx: { tenant: number }) => unknown) {
  const spy = spyExecutor();
  return { ...spy, query: createGridQuery<Record<string, unknown>, { tenant: number }, unknown>({ columns, executor: spy.executor, rowScope: rowScope as never }) };
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

afterEach(() => {
  process.off("unhandledRejection", onUnhandled);
});

describe("an async rowScope", () => {
  it.each(entries)("%s refuses it before the executor reads or writes a row, and leaves no unhandled rejection", async (_name, call) => {
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
    for (const rowScope of [async (ctx: { tenant: number }) => ({ tenant: ctx.tenant }), async () => Promise.reject(new Error("session gone"))]) {
      const { query, reads } = makeQuery(rowScope);
      const apply = vi.fn(async () => ({ rejected: [] }));
      await expect((async () => call(query, apply as never))()).rejects.toThrow("rowScope: returned a promise; return the scope synchronously from the context of the call");
      expect(reads).toEqual([]);
      expect(apply).not.toHaveBeenCalled();
    }
    await new Promise((resolve) => setTimeout(resolve));
    expect(unhandled).toEqual([]);
  });

  it("a sync rowScope still scopes every entry", async () => {
    const { query } = makeQuery((ctx) => ({ tenant: ctx.tenant }));
    const unscoped = createGridQuery<Record<string, unknown>, never, unknown>({ columns, executor: spyExecutor().executor });
    expect(query.parse({ spec, start: 0, end: 10 }, context).where).not.toEqual(unscoped.parse({ spec, start: 0, end: 10 }).where);
  });
});

describe("an async nativeValue", () => {
  it("refuses the change with one throw and leaves no unhandled rejection", async () => {
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
    const { executor } = spyExecutor();
    const query = createGridQuery<Record<string, unknown>, never, unknown>({ columns, executor: { ...executor, nativeValue: async () => Promise.reject(new Error("driver gone")) } });
    expect(() => query.validateChange(change)).toThrow('nativeValue: returned a promise for "name", so the change is refused; convert the value synchronously');
    await new Promise((resolve) => setTimeout(resolve));
    expect(unhandled).toEqual([]);
  });
});

describe("a foreign thenable from the executor or rowScope", () => {
  it("nativeValue may answer a lazy SQL fragment: the change keeps it, and its then never runs", () => {
    // oxlint-disable-next-line unicorn/no-thenable -- a lazy thenable, like a query builder fragment
    const fragment = { then: vi.fn(), sql: "now()" };
    const { executor } = spyExecutor();
    const query = createGridQuery<Record<string, unknown>, never, unknown>({ columns, executor: { ...executor, nativeValue: () => fragment } });
    expect(query.validateChange(change).updates[0]!.values).toEqual({ name: fragment });
    expect(fragment.then).not.toHaveBeenCalled();
  });

  it("a rowScope thenable is refused as a non-scope, and its then never runs", () => {
    // oxlint-disable-next-line unicorn/no-thenable -- a lazy thenable, like a query builder fragment
    const scope = { then: vi.fn() };
    const { query, reads } = makeQuery(() => scope);
    expect(() => query.parse({ spec, start: 0, end: 10 }, context)).toThrow("rowScope:");
    expect(() => query.parse({ spec, start: 0, end: 10 }, context)).not.toThrow("returned a promise");
    expect({ thenCalls: scope.then.mock.calls.length, reads }).toEqual({ thenCalls: 0, reads: [] });
  });
});
