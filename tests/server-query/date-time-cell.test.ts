// @vitest-environment node
import Database from "better-sqlite3";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as drizzleSqlite } from "drizzle-orm/better-sqlite3";
import { integer, pgTable, timestamp } from "drizzle-orm/pg-core";
import { integer as sqliteInteger, sqliteTable, text as sqliteText } from "drizzle-orm/sqlite-core";
import { Kysely, PGliteDialect, SqliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineColumnMap, handleGridRequest, type RowsAnswer, type ValuesAnswer } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";
import { createKyselyGridQuery } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { CASE_ROWS, CASE_ZONE, FILTER_CASES } from "@/registry/default/blocks/data-grid-date-time/test/filter-cases.test-helper";

type Engine = "pg" | "sqlite";
type Query = { fetchRows(input: unknown): Promise<RowsAnswer<Record<string, unknown>>>; filterValues(input: unknown): Promise<ValuesAnswer> };

const columnsOf = (engine: Engine) =>
  defineColumnMap({
    id: { type: "number", numeric: "int4", primaryKey: true },
    at: { type: "date", time: true, storage: engine === "pg" ? "native" : "iso-text" },
  });
const pgEvents = pgTable("events", { id: integer("id").primaryKey(), at: timestamp("at", { withTimezone: true }) });
const sqliteEvents = sqliteTable("events", { id: sqliteInteger("id").primaryKey(), at: sqliteText("at") });

let pg: PGlite;
let sqlite: Database.Database;
const adapters: [string, Engine, () => Query][] = [
  ["drizzle", "pg", () => createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgEvents, columns: columnsOf("pg"), timeZone: CASE_ZONE }) as unknown as Query],
  ["kysely", "pg", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }) as never, table: "events", dialect: "pg", columns: columnsOf("pg"), timeZone: CASE_ZONE }) as unknown as Query],
  ["drizzle", "sqlite", () => createDrizzleGridQuery({ db: drizzleSqlite(sqlite) as never, table: sqliteEvents, columns: columnsOf("sqlite"), timeZone: CASE_ZONE }) as unknown as Query],
  ["kysely", "sqlite", () => createKyselyGridQuery({ db: new Kysely({ dialect: new SqliteDialect({ database: sqlite }) }) as never, table: "events", dialect: "sqlite", columns: columnsOf("sqlite"), timeZone: CASE_ZONE }) as unknown as Query],
];

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create table events (id integer primary key, at timestamptz)");
  for (const row of CASE_ROWS) await pg.query("insert into events values ($1, $2)", [row.id, row.at]);
  sqlite = new Database(":memory:");
  sqlite.exec("create table events (id integer primary key, at text)");
  const insert = sqlite.prepare("insert into events values (?, ?)");
  for (const row of CASE_ROWS) insert.run(row.id, row.at);
}, 60_000);

afterAll(async () => {
  await pg.close();
  sqlite.close();
});

const idsOf = (answer: RowsAnswer<Record<string, unknown>>) => answer.rows.map((row) => Number(row["id"]));

// One server answer serves every server mode: paginated pages (PS), scroll blocks (Z), sortMode="server" (SS), and filterMode="server" (FS).
describe.each(adapters)("%s on %s answers a dateTime column for filterMode server, sortMode server, paginated pages, and scroll blocks", (_name, engine, make) => {
  it.each(FILTER_CASES.map((c) => [c.operator, JSON.stringify(c.value ?? null), c] as const))("filterMode server: %s %s keeps the rows of the shared case table", async (_, __, c) => {
    const answer = await make().fetchRows({ spec: { filters: [{ columnId: "at", operator: c.operator, value: c.value }], sorts: [{ columnId: "id", direction: "asc" }] }, start: 0, end: 20 });
    expect(idsOf(answer)).toEqual(c.ids);
  });

  it("sortMode server orders the instants as the client compare does, empty last", async () => {
    const client = [...CASE_ROWS].sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : dateTimeCellType.compare!(a.at, b.at))).map((row) => row.id);
    const answer = await make().fetchRows({ spec: { sorts: [{ columnId: "at", direction: "asc" }] }, start: 0, end: 20 });
    expect(idsOf(answer)).toEqual(client);
  });

  it("paginated pages and scroll blocks answer the rows of their range", async () => {
    const spec = { filters: [{ columnId: "at", operator: "gte", value: "2026-03-29" }], sorts: [{ columnId: "at", direction: "asc" }] };
    const first = await make().fetchRows({ spec, start: 0, end: 4 });
    const second = await make().fetchRows({ spec, start: 4, end: 8 });
    expect([...idsOf(first), ...idsOf(second)]).toEqual([2, 3, 4, 5, 6, 7, 8, 10]);
  });

  it("writes rows back as the canonical instant text the cell type stores", async () => {
    const answer = await make().fetchRows({ spec: { sorts: [{ columnId: "id", direction: "asc" }] }, start: 0, end: 20 });
    expect(answer.rows.map((row) => row["at"])).toEqual(CASE_ROWS.map((row) => row.at));
  });

  it.runIf(engine === "sqlite")("refuses set values in a zone other than UTC, and lists UTC days in UTC", async () => {
    await expect(make().filterValues({ columnId: "at", query: "", filters: [] })).rejects.toMatchObject({ code: "unsupported" });
    const utc = createDrizzleGridQuery({ db: drizzleSqlite(sqlite) as never, table: sqliteEvents, columns: columnsOf("sqlite") });
    const answer = await utc.filterValues({ columnId: "at", query: "", filters: [] });
    const client = new Set(CASE_ROWS.flatMap((row) => dateTimeCellType.filter!.setValues!(row.at, {}).map((entry) => entry.value)));
    expect(answer.values.map((entry) => entry.value).filter((value) => value !== "").sort()).toEqual([...client].sort());
  });

  it.runIf(engine === "pg")("lists set values as the days the client setValues lists", async () => {
    const answer = await make().filterValues({ columnId: "at", query: "", filters: [] });
    const client = new Set(CASE_ROWS.flatMap((row) => dateTimeCellType.filter!.setValues!(row.at, { timeZone: CASE_ZONE }).map((entry) => entry.value)));
    expect(answer.values.map((entry) => entry.value).filter((value) => value !== "").sort()).toEqual([...client].sort());
  });
});

describe("PostgreSQL set values of a time column", () => {
  const textColumns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true }, at: { type: "date", time: true, storage: "iso-text" } });
  const refusing: [string, () => Query][] = [
    ["drizzle with a fixed offset", () => createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgEvents, columns: columnsOf("pg"), timeZone: "+05:30" }) as unknown as Query],
    ["kysely with a fixed offset", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }) as never, table: "events", dialect: "pg", columns: columnsOf("pg"), timeZone: "+05:30" }) as unknown as Query],
    ["drizzle without native storage", () => createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgEvents, columns: textColumns, timeZone: CASE_ZONE }) as unknown as Query],
    ["kysely without native storage", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }) as never, table: "events", dialect: "pg", columns: textColumns, timeZone: CASE_ZONE }) as unknown as Query],
  ];

  it.each(refusing)("refuses %s as unsupported, which answers HTTP 501", async (_name, make) => {
    const query = make();
    await expect(query.filterValues({ columnId: "at", query: "", filters: [] })).rejects.toMatchObject({ name: "QueryError", code: "unsupported" });
    const response = await handleGridRequest(new Request("http://x/values", { method: "POST", body: JSON.stringify({ columnId: "at", query: "", filters: [] }) }), query.filterValues);
    expect(response.status).toBe(501);
  });
});
