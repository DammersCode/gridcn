import { describe, expect, it } from "vitest";
import { defineColumnMap } from "./data-grid-server-query";
import { createGridQuery, type QueryExecutor } from "./data-grid-server-query-sdk";

const columns = defineColumnMap({
  id: { type: "number", numeric: "int4", primaryKey: true },
  name: { type: "text" },
  tenant: { type: "number", numeric: "int4", required: true },
  owner: { type: "number", numeric: "int4", field: "tenant" },
});

const executor: QueryExecutor<unknown, unknown> = {
  capabilities: { caseInsensitiveText: "native", likeEscape: true, literalAsterisk: true, nullsLast: "native", aggregates: true, groupBy: true, localDayGrouping: true },
  selectRows: async () => [],
  countRows: async () => 0,
  selectValues: async () => [],
  aggregate: async () => ({}),
  selectGroups: async () => [],
  countGroups: async () => 0,
  where: (plan) => plan.where,
  orderBy: () => null,
  nativeValue: (column, value) => (column.id === "tenant" ? { native: value } : value),
};

const query = createGridQuery<Record<string, unknown>, { tenant: number }, unknown>({ columns, executor, rowScope: (ctx) => ({ tenant: ctx.tenant }) });
const tenantSeven = { context: { tenant: 7 } };

describe("the factory's parseImportRows under rowScope", () => {
  it("writes the scope value over a cross-tenant value of the client", () => {
    expect(query.parseImportRows({ rows: [{ id: 1, name: "a", tenant: 99 }] }, tenantSeven)).toEqual({ rows: [{ name: "a", tenant: { native: 7 } }], rejected: [] });
  });

  it("writes the scope value over an alias id of the scoped field", () => {
    expect(query.parseImportRows({ rows: [{ id: 1, owner: 99 }] }, tenantSeven).rows).toEqual([{ tenant: { native: 7 } }]);
  });

  it("puts the scope value on every row, and does not refuse a required scoped column the client left out", () => {
    expect(query.parseImportRows({ rows: [{ id: 1 }, { id: 2, name: "b" }] }, tenantSeven)).toEqual({ rows: [{ tenant: { native: 7 } }, { name: "b", tenant: { native: 7 } }], rejected: [] });
  });

  it("puts the value of a serverOnly scoped column on every row", () => {
    const hidden = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true }, tenant: { type: "number", numeric: "int4", serverOnly: true } });
    const scopedQuery = createGridQuery<Record<string, unknown>, { tenant: number }, unknown>({ columns: hidden, executor, rowScope: (ctx) => ({ tenant: ctx.tenant }) });
    expect(scopedQuery.parseImportRows({ rows: [{ id: 1 }] }, tenantSeven).rows).toEqual([{ tenant: { native: 7 } }]);
  });

  it("skips the client's primary key and an alias id of it, so the database assigns the key", () => {
    const aliased = defineColumnMap({ id: { type: "number", numeric: "int8", primaryKey: true }, rowNo: { type: "number", numeric: "int8", field: "id" }, name: { type: "text" } });
    const unscoped = createGridQuery<Record<string, unknown>, never, unknown>({ columns: aliased, executor });
    expect(unscoped.parseImportRows({ rows: [{ id: 9, name: "a" }, { rowNo: 10, name: "b" }] })).toEqual({ rows: [{ name: "a" }, { name: "b" }], rejected: [] });
  });

  it("throws without a context", () => {
    expect(() => (query.parseImportRows as (input: unknown) => unknown)({ rows: [{ id: 1 }] })).toThrow("rowScope is set and the call has no `context`");
  });
});
