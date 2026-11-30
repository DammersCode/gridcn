import Database from "better-sqlite3";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as drizzleSqlite } from "drizzle-orm/better-sqlite3";
import { type SQL, asc, eq } from "drizzle-orm";
import { date, integer, pgTable, timestamp } from "drizzle-orm/pg-core";
import { integer as sqliteInteger, sqliteTable } from "drizzle-orm/sqlite-core";
import { Kysely, PGliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type GridQuery, defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";
import type { PlanColumn } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query-sdk";
import { serializeValue } from "@/registry/default/blocks/data-grid-server-query/serialize-row";
import { createKyselyGridQuery } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";

const zone = process.env["TZ"];
// West of UTC, so a day read from local fields of a UTC-midnight Date shifts back.
process.env["TZ"] = "America/New_York";
afterAll(() => {
  if (zone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = zone;
});

const pgEvents = pgTable("events", {
  id: integer("id").primaryKey(),
  day: date("day", { mode: "date" }),
  at: timestamp("at", { mode: "date" }),
  atz: timestamp("atz", { mode: "date", withTimezone: true }),
});
const sqliteEvents = sqliteTable("events", { id: sqliteInteger("id").primaryKey(), at: sqliteInteger("at", { mode: "timestamp" }) });
const pgColumns = defineColumnMap({
  id: { type: "number", numeric: "int4", primaryKey: true },
  day: { type: "date" },
  at: { type: "date", time: true, storage: "native" },
  atz: { type: "date", time: true, storage: "native" },
});
const sqliteColumns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true }, at: { type: "date", time: true, storage: "epoch-s" } });
// 02:00 UTC is the evening before in New York.
const EARLY = "2024-03-05T02:00:00.000Z";

let pg: PGlite;
let sqlite: Database.Database;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create table events (id integer primary key, day date, at timestamp, atz timestamptz); insert into events values (1, '2024-03-05', '2024-03-05 02:00', '${EARLY}')`);
  sqlite = new Database(":memory:");
  sqlite.exec(`create table events (id integer primary key, at integer); insert into events values (1, ${Date.parse(EARLY) / 1000})`);
}, 60_000);
afterAll(async () => {
  await pg.close();
  sqlite.close();
});

const update = (cells: Record<string, unknown>) => ({ ops: [{ type: "update", rowId: "1", row: {}, prev: {}, cells: Object.entries(cells).map(([columnId, value]) => ({ columnId, value, prev: null })) }] });

describe("Drizzle writes and reads date columns of mode date", () => {
  it("saves a day and instants into PostgreSQL date and timestamp columns", async () => {
    const db = drizzle(pg);
    const query = createDrizzleGridQuery({ db: db as never, table: pgEvents, columns: pgColumns }) as unknown as GridQuery<Record<string, unknown>, never, SQL>;
    const run = query.save(async (change) => ({ updates: await Promise.all(change.updates.map(async (write) => (await db.update(pgEvents).set(write.values).where(write.where)).affectedRows ?? 1)), deletes: [], moves: [] }));
    await expect(run(update({ day: "2024-04-01", at: "2024-04-01T02:00:00.000Z", atz: "2024-04-01T02:00:00.000Z" }))).resolves.toEqual({ rejected: [] });
    expect((await pg.query("select day::text, at::text, (atz at time zone 'UTC')::text as atz from events")).rows).toEqual([{ day: "2024-04-01", at: "2024-04-01 02:00:00", atz: "2024-04-01 02:00:00" }]);
    await pg.exec(`update events set day = '2024-03-05', at = '2024-03-05 02:00', atz = '${EARLY}'`);
  });

  it("saves an instant into a SQLite integer timestamp column", async () => {
    const db = drizzleSqlite(sqlite);
    const query = createDrizzleGridQuery({ db: db as never, table: sqliteEvents, columns: sqliteColumns }) as unknown as GridQuery<Record<string, unknown>, never, SQL>;
    const run = query.save(async (change) => ({ updates: change.updates.map((write) => db.update(sqliteEvents).set(write.values).where(write.where).run().changes), deletes: [], moves: [] }));
    await expect(run(update({ at: "2024-04-01T02:00:00.000Z" }))).resolves.toEqual({ rejected: [] });
    expect(db.select({ at: sqliteEvents.at }).from(sqliteEvents).orderBy(asc(sqliteEvents.id)).all()).toEqual([{ at: new Date("2024-04-01T02:00:00.000Z") }]);
  });

  it("imports a day and instants into PostgreSQL date and timestamp columns and a SQLite integer timestamp column", async () => {
    const db = drizzle(pg);
    const query = createDrizzleGridQuery({ db: db as never, table: pgEvents, columns: pgColumns });
    const parsed = query.parseImportRows({ rows: [{ id: 2, day: "2024-04-01", at: "2024-04-01T02:00:00.000Z", atz: "2024-04-01T02:00:00.000Z" }] });
    expect(parsed.rejected).toEqual([]);
    await db.insert(pgEvents).values(parsed.rows as never);
    expect((await pg.query("select day::text, at::text, (atz at time zone 'UTC')::text as atz from events where id = 2")).rows).toEqual([{ day: "2024-04-01", at: "2024-04-01 02:00:00", atz: "2024-04-01 02:00:00" }]);
    await pg.exec("delete from events where id = 2");

    const lite = drizzleSqlite(sqlite);
    const liteQuery = createDrizzleGridQuery({ db: lite as never, table: sqliteEvents, columns: sqliteColumns });
    lite.insert(sqliteEvents).values(liteQuery.parseImportRows({ rows: [{ id: 2, at: "2024-04-01T02:00:00.000Z" }] }).rows as never).run();
    expect(lite.select({ at: sqliteEvents.at }).from(sqliteEvents).where(eq(sqliteEvents.id, 2)).all()).toEqual([{ at: new Date("2024-04-01T02:00:00.000Z") }]);
    sqlite.exec("delete from events where id = 2");
  });

  it("reads a date column as its stored day west of UTC", async () => {
    const query = createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgEvents, columns: pgColumns });
    await expect(query.fetchRows({ spec: {}, start: 0, end: 10 })).resolves.toMatchObject({ rows: [{ id: 1, day: "2024-03-05", at: EARLY, atz: EARLY }] });
  });

  it("keys a date group by its stored day west of UTC", async () => {
    const query = createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgEvents, columns: pgColumns });
    await expect(query.fetchRows({ spec: { groupBy: ["day"] }, groupPath: [], childKind: "groups", start: 0, end: 10 })).resolves.toMatchObject({ groups: [{ key: "2024-03-05" }] });
  });

  it("reads the UTC-midnight Date that PGlite answers through Kysely as its stored day", async () => {
    const query = createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }) as never, table: "events", dialect: "pg", columns: pgColumns });
    await expect(query.fetchRows({ spec: {}, start: 0, end: 10 })).resolves.toMatchObject({ rows: [{ id: 1, day: "2024-03-05" }] });
  });

  it("reads the local-midnight Date of node-postgres as its local day east of UTC", () => {
    process.env["TZ"] = "Europe/Berlin";
    try {
      expect(serializeValue(new Date(2024, 2, 5), { kind: "date" } as PlanColumn)).toBe("2024-03-05");
    } finally {
      process.env["TZ"] = "America/New_York";
    }
  });
});

const valueQueries = [
  ["drizzle", () => createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgEvents, columns: pgColumns, timeZone: "America/New_York" })],
  ["kysely", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }) as never, table: "events", dialect: "pg", columns: pgColumns, timeZone: "America/New_York" })],
] as const;

describe.each(["UTC", "Asia/Tokyo"])("with the session time zone %s", (sessionZone) => {
  beforeAll(() => pg.exec(`set time zone '${sessionZone}'`));
  afterAll(() => pg.exec("reset time zone"));

  describe.each(valueQueries)("%s lists the set values of a time column by the day in timeZone", (_name, make) => {
    it.each(["at", "atz"])("%s lists the day its day filter keeps", async (columnId) => {
      const query = make();
      await expect(query.filterValues({ columnId, spec: {} })).resolves.toMatchObject({ values: [{ value: "2024-03-04", count: 1 }] });
      await expect(query.fetchRows({ spec: { filters: [{ columnId, operator: "equals", value: "2024-03-04" }] }, start: 0, end: 10 })).resolves.toMatchObject({ rows: [{ id: 1 }] });
    });
  });
});
