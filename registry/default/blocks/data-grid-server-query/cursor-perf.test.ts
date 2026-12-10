// @vitest-environment node
import { describe, expect, it } from "vitest";
import { type ColumnSpec, defineColumnMap } from "./column-map";
import { type AdapterCapabilities, type QueryExecutor, type RowsAnswer, createGridQuery } from "./create-grid-query";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { QueryError } from "./errors";
import type { Predicate, RowsPlan } from "./plan";

type Row = Record<string, unknown>;
type Call = { plan: RowsPlan; offset: number; limit: number };

const CAPABILITIES: AdapterCapabilities = {
  caseInsensitiveText: "native",
  likeEscape: true,
  literalAsterisk: true,
  nullsLast: "native",
  aggregates: true,
  groupBy: true,
  localDayGrouping: true,
  exactInstantKeys: true,
};

function spy(rows: Row[], capabilities: Partial<AdapterCapabilities> = {}) {
  const calls: Call[] = [];
  let counts = 0;
  const executor: QueryExecutor<Predicate, unknown> = {
    capabilities: { ...CAPABILITIES, ...capabilities },
    selectRows: async (plan, page) => {
      calls.push({ plan, offset: page.offset, limit: page.limit });
      return rows.slice(0, page.limit);
    },
    countRows: async () => {
      counts++;
      return rows.length;
    },
    selectValues: async () => [],
    aggregate: async () => ({}),
    selectGroups: async () => [],
    countGroups: async () => 0,
    where: (plan) => plan.where,
    orderBy: () => null,
  };
  return { executor, calls, counts: () => counts };
}

const SPECS = {
  id: { type: "number", numeric: "int8", primaryKey: true },
  name: { type: "text", maxLength: 20 },
  title: { type: "text", maxLength: 20, required: true },
  qty: { type: "number", numeric: "int4" },
  price: { type: "number", numeric: "decimal" },
  uid: { type: "text", native: "uuid" },
  kind: { type: "select", native: "enum", choices: ["a", "b"] },
  stamp: { type: "date", time: true },
  seen: { type: "date", time: true, storage: "epoch-ms" },
  tenant: { type: "number", numeric: "int4", serverOnly: true },
} satisfies Record<string, ColumnSpec>;
const columns = defineColumnMap(SPECS);

function cursorQuery(rows: Row[], options: { capabilities?: Partial<AdapterCapabilities>; maxCursorBytes?: number; maxOffset?: number; scoped?: boolean } = {}) {
  const fake = spy(rows, options.capabilities);
  const query = createGridQuery<Row, { tenant: number }, Predicate, unknown, string>({
    columns,
    executor: fake.executor,
    paging: "cursor",
    limits: { maxCursorBytes: options.maxCursorBytes, maxOffset: options.maxOffset },
    rowScope: options.scoped ? (context) => ({ tenant: context.tenant }) : undefined,
  });
  const fetch = (input: unknown) => query.fetchRows(input, { context: { tenant: 1 } }) as Promise<RowsAnswer<Row, string>>;
  return { query, fetch, ...fake };
}

const page = (spec: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ spec, start: 0, end: 2, ...extra });
const ROWS: Row[] = [
  { id: 1, name: "b", qty: 3 },
  { id: 2, name: null, qty: 3 },
  { id: 3, name: "", qty: 1 },
];

async function expectBadCursor(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(QueryError);
  expect(error).toMatchObject({ code: "bad-cursor", path: ["cursor"], message: "bad-cursor at cursor" });
}

describe("cursor paging: bad cursors", () => {
  async function realCursor(spec: Record<string, unknown> = {}) {
    const { fetch } = cursorQuery(ROWS);
    return { fetch, cursor: (await fetch(page(spec))).nextCursor! };
  }

  it("refuses an over-long cursor before it decodes it", async () => {
    const { fetch } = await realCursor();
    const decodeMs = bestMs(() => { try { JSON.parse(atob("A".repeat(5_000_000))); } catch { /* the cost under test is the decode */ } });
    const cursor = "A".repeat(5_000_000);
    const limit = budget({ floor: 1, cap: 4, k: 0.5, reference: decodeMs });
    // the fastest of up to 20 refusals: one slow run under load is not the cost of the refusal
    let elapsed = Infinity;
    for (let run = 0; run < 20 && elapsed >= limit; run++) {
      const started = performance.now();
      await expectBadCursor(fetch(page({}, { cursor })));
      elapsed = Math.min(elapsed, performance.now() - started);
    }
    expect(elapsed).toBeLessThan(limit);
  });
});
