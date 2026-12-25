// @vitest-environment node
import Database from "better-sqlite3";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as drizzleSqlite } from "drizzle-orm/better-sqlite3";
import { bigint, doublePrecision, integer, numeric, pgTable, text } from "drizzle-orm/pg-core";
import { integer as sqliteInteger, real, sqliteTable, text as sqliteText } from "drizzle-orm/sqlite-core";
import { Kysely, PGliteDialect, SqliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineColumnMap, type GroupsAnswer } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";
import { createKyselyGridQuery } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";
import { readGroupsAnswer } from "@/registry/default/blocks/data-grid-server/read-groups-answer";

const pgBig = pgTable("big", { id: integer("id").primaryKey(), grp: text("grp"), n: bigint("n", { mode: "number" }), d: numeric("d", { precision: 30, scale: 2 }), f: doublePrecision("f") });
const sqliteBig = sqliteTable("big", { id: sqliteInteger("id").primaryKey(), grp: sqliteText("grp"), n: sqliteInteger("n"), d: sqliteText("d"), f: real("f") });
const columns = defineColumnMap({
  id: { type: "number", numeric: "int4", primaryKey: true },
  grp: { type: "text" },
  n: { type: "number", numeric: "int8", aggregate: "sum" },
  d: { type: "number", numeric: "decimal", scale: 2, aggregate: "sum" },
  dAvg: { type: "number", numeric: "decimal", scale: 2, field: "d", aggregate: "avg" },
  f: { type: "number", numeric: "float", aggregate: "sum" },
});
const aggregates = [
  { columnId: "n", reducer: "sum" },
  { columnId: "d", reducer: "sum" },
  { columnId: "dAvg", reducer: "avg" },
  { columnId: "f", reducer: "sum" },
] as const;
const request = { spec: { sorts: [], filters: [], searchText: "", groupBy: ["grp"], aggregates }, groupPath: [], childKind: "groups", start: 0, end: 10 };
const ROWS = `(1, 'a', 9007199254740993, 123456789012345.60, 0.1), (2, 'a', 2, 0.07, 0.2), (3, 'b', 5, 10.50, 1.5)`;

let pg: PGlite;
let sqlite: Database.Database;
type FetchRows = (input: unknown) => Promise<unknown>;
const pgAdapters: [string, () => FetchRows][] = [
  ["drizzle", () => createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgBig, columns }).fetchRows],
  ["kysely", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }), table: "big", dialect: "pg", columns }).fetchRows],
];
const sqliteAdapters: [string, () => FetchRows][] = [
  ["drizzle", () => createDrizzleGridQuery({ db: drizzleSqlite(sqlite) as never, table: sqliteBig, columns }).fetchRows],
  ["kysely", () => createKyselyGridQuery({ db: new Kysely({ dialect: new SqliteDialect({ database: sqlite }) }), table: "big", dialect: "sqlite", columns }).fetchRows],
];

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create table big (id integer primary key, grp text, n bigint, d numeric(30,2), f double precision); insert into big values ${ROWS};`);
  sqlite = new Database(":memory:");
  sqlite.exec(`create table big (id integer primary key, grp text, n integer, d numeric, f real); insert into big values ${ROWS};`);
}, 60_000);

afterAll(async () => {
  await pg.close();
  sqlite.close();
});

async function readAnswer(make: () => FetchRows) {
  const answer = (await make()(request)) as GroupsAnswer;
  const warnings: string[] = [];
  const read = readGroupsAnswer(answer, { start: 0, end: 10 }, { topLevel: true, aggregates }, (_kind, message) => warnings.push(message));
  expect(warnings).toEqual([]);
  return (key: string) => read.groups.find((group) => group.key === key)?.aggregates;
}

describe.each(pgAdapters)("PGlite %s: number aggregates beyond 15 digits", (_name, make) => {
  it("reach the grid reader digit for digit; avg, float, and small sums stay numbers", async () => {
    const groupOf = await readAnswer(make);
    expect(groupOf("a")).toEqual({ n: "9007199254740995", d: "123456789012345.67", dAvg: Number("61728394506172.835"), f: 0.1 + 0.2 });
    expect(groupOf("b")).toEqual({ n: 5, d: 10.5, dAvg: 10.5, f: 1.5 });
  });
});

// SQLite sums a decimal as REAL, so its digits beyond 15 are lost in SQL; the documented limit.
describe.each(sqliteAdapters)("SQLite %s: number aggregates", (_name, make) => {
  it("answer an int8 sum digit for digit and a decimal sum as the nearest double", async () => {
    const groupOf = await readAnswer(make);
    const realSum = 123456789012345.6 + 0.07;
    expect(groupOf("a")).toEqual({ n: "9007199254740995", d: realSum, dAvg: realSum / 2, f: 0.1 + 0.2 });
    expect(groupOf("b")).toEqual({ n: 5, d: 10.5, dAvg: 10.5, f: 1.5 });
  });
});

const keyColumns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true }, d: { type: "number", numeric: "decimal" } });
const pgKeyAdapters: [string, () => FetchRows][] = [
  ["drizzle", () => createDrizzleGridQuery({ db: drizzle(pg) as never, table: pgBig, columns: keyColumns }).fetchRows],
  ["kysely", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }), table: "big", dialect: "pg", columns: keyColumns }).fetchRows],
];

describe.each(pgKeyAdapters)("PGlite %s: a decimal group key beyond 15 digits", (_name, make) => {
  beforeAll(() => pg.exec("insert into big (id, d) values (4, 12345678901234567.25)"));
  afterAll(() => pg.exec("delete from big where id = 4"));

  it("answers the key digit for digit, so its group opens to its rows", async () => {
    const spec = { sorts: [], filters: [], searchText: "", groupBy: ["d"] };
    const answer = (await make()({ spec, groupPath: [], childKind: "groups", start: 0, end: 10 })) as GroupsAnswer;
    expect(answer.groups.map((group) => group.key)).toContain("12345678901234567.25");
    const opened = (await make()({ spec, groupPath: [{ columnId: "d", key: "12345678901234567.25" }], childKind: "rows", start: 0, end: 10 })) as { rows: unknown[] };
    expect(opened.rows).toEqual([{ id: 4, d: "12345678901234567.25" }]);
  });
});

const FINE = "2.000000000000000000001";
// One row per value, its id the position from 1: tiny and large values, which SQLite writes with an exponent, and a negative one.
const FINE_VALUES: [string, string | number][] = [[FINE, FINE], ["2", 2], ["2.5", 2.5], ["-2.5", -2.5], ["0.00001", 0.00001], ["100000000000000000", 100000000000000000], ["1234567890123456", 1234567890123456], ["0.00000033000000000000003", "0.00000033000000000000003"]];
const fineRows = FINE_VALUES.map(([text], index) => `(${index + 1}, '${text}')`).join(", ");
const fineSqlite = new Database(":memory:");
const fineTable = sqliteTable("fine", { id: sqliteInteger("id").primaryKey(), d: sqliteText("d") });
const kyselySqlite = (database: Database.Database) => createKyselyGridQuery({ db: new Kysely({ dialect: new SqliteDialect({ database }) }), table: "fine", dialect: "sqlite", columns: keyColumns }).fetchRows;
const fineEngines: [string, () => FetchRows][] = [
  ["PGlite kysely", () => createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }), table: "fine", dialect: "pg", columns: keyColumns }).fetchRows],
  ["SQLite TEXT kysely", () => kyselySqlite(fineSqlite)],
  ["SQLite TEXT drizzle", () => createDrizzleGridQuery({ db: drizzleSqlite(fineSqlite), table: fineTable, columns: keyColumns }).fetchRows],
];

const idsOf = async (fetchRows: FetchRows, extra: Record<string, unknown>) => ((await fetchRows({ start: 0, end: 20, ...extra })) as { rows: { id: number }[] }).rows.map((row) => row.id);
const filtered = (fetchRows: FetchRows, operator: string, value: unknown) => idsOf(fetchRows, { spec: { filters: [{ columnId: "d", operator, value }] } });
const opened = (fetchRows: FetchRows, key: unknown) => idsOf(fetchRows, { spec: { groupBy: ["d"] }, groupPath: [{ columnId: "d", key }] });
const keysOf = async (fetchRows: FetchRows) => ((await fetchRows({ spec: { groupBy: ["d"] }, start: 0, end: 20 })) as GroupsAnswer).groups.map((entry) => entry.key);

describe.each(fineEngines)("%s: decimals that a double cannot write back", (_name, make) => {
  beforeAll(async () => {
    await pg.exec(`drop table if exists fine; create table fine (id int primary key, d numeric); insert into fine values ${fineRows}`);
    fineSqlite.exec(`drop table if exists fine; create table fine (id integer primary key, d text); insert into fine values ${fineRows}`);
  });

  it("keep every digit in rows and group keys, and each group opens to its own row", async () => {
    const wire = FINE_VALUES.map(([, value]) => value);
    expect(((await make()({ start: 0, end: 20 })) as { rows: { d: unknown }[] }).rows.map((row) => row.d)).toEqual(wire);
    const keys = await keysOf(make());
    expect(keys).toHaveLength(wire.length);
    expect(new Set(keys)).toEqual(new Set(wire));
    for (const [index, key] of wire.entries()) expect(await opened(make(), key)).toEqual([index + 1]);
  });

  it("match equals, notEquals, and the set filters by every digit", async () => {
    for (const [index, [text]] of FINE_VALUES.entries()) expect(await filtered(make(), "equals", text)).toEqual([index + 1]);
    expect(await filtered(make(), "isAnyOf", [FINE, "100000000000000000"])).toEqual([1, 6]);
    expect(await filtered(make(), "isNoneOf", [FINE, "2.5", "-2.5"])).toEqual([2, 5, 6, 7, 8]);
    expect(await filtered(make(), "notEquals", "2")).toEqual([1, 3, 4, 5, 6, 7, 8]);
  });
});

describe("SQLite: a decimal that is not stored as its digits", () => {
  const withRows = async (sql: string, run: (fetchRows: FetchRows) => Promise<void>) => {
    const database = new Database(":memory:");
    database.exec(sql);
    await run(kyselySqlite(database));
    database.close();
  };

  it("matches the text that SQLite writes for a double, such as `2.0` and `1.0e-05`", () =>
    withRows("create table fine (id integer primary key, d text); insert into fine values (1, 2.0), (2, 0.00001), (3, null)", async (fetchRows) => {
      expect(await opened(fetchRows, 2)).toEqual([1]);
      expect(await opened(fetchRows, 0.00001)).toEqual([2]);
      expect(await filtered(fetchRows, "equals", "0.00001")).toEqual([2]);
      expect(await filtered(fetchRows, "notEquals", "2")).toEqual([2, 3]);
      expect(await filtered(fetchRows, "isNoneOf", ["2"])).toEqual([2, 3]);
    }));

  it("writes only the row of a decimal key, by its index", () => {
    const database = new Database(":memory:");
    database.exec(`create table fine (d text primary key, id integer); insert into fine values ('1.5', 1), ('1.50', 2), ('2', 3), ('${FINE}', 4)`);
    const keyed = sqliteTable("fine", { d: sqliteText("d").primaryKey(), id: sqliteInteger("id") });
    const db = drizzleSqlite(database);
    const query = createDrizzleGridQuery({ db, table: keyed, columns: defineColumnMap({ d: { type: "number", numeric: "decimal", primaryKey: true }, id: { type: "number", numeric: "int4" } }) });
    const { deletes } = query.validateChange({ ops: ["1.5", "2", FINE].map((rowId) => ({ type: "delete", rowId, row: {} })) });
    for (const [index, id] of [1, 3, 4].entries()) {
      const found = db.select({ id: keyed.id }).from(keyed).where(deletes[index]!.where);
      expect(found.all()).toEqual([{ id }]);
      const { sql, params } = found.toSQL();
      expect(JSON.stringify(database.prepare(`explain query plan ${sql}`).all(...params))).toContain("SEARCH fine USING INDEX");
    }
    database.close();
  });

  it("reads pivot cells and a rowScope by every digit", async () => {
    const database = new Database(":memory:");
    database.exec(`create table fine (id integer primary key, d text, g text); insert into fine values (1, '${FINE}', 'a'), (2, '2', 'a'), (3, '2', 'b')`);
    const columns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true, aggregate: "count" }, d: { type: "number", numeric: "decimal" }, g: { type: "text" } });
    const { fetchRows } = createKyselyGridQuery<Record<string, unknown>, { d: string }>({ db: new Kysely({ dialect: new SqliteDialect({ database }) }), table: "fine", dialect: "sqlite", columns, rowScope: (context) => context });
    expect(((await fetchRows({ start: 0, end: 10 }, { context: { d: FINE } })) as { rows: { id: number }[] }).rows.map((row) => row.id)).toEqual([1]);
    const unscoped = createKyselyGridQuery({ db: new Kysely({ dialect: new SqliteDialect({ database }) }), table: "fine", dialect: "sqlite", columns });
    const spec = { groupBy: ["g"], aggregates: [{ columnId: "id", reducer: "count" }], pivot: { columnIds: ["d"] } };
    const answer = (await unscoped.fetchRows({ spec, start: 0, end: 10 })) as GroupsAnswer;
    expect(answer.pivotColumns?.map(({ path }) => path[0])).toEqual([2, FINE]);
    expect(answer.groups.map((entry) => entry.pivotCells)).toEqual([[1, 1], [1, 0]]);
    database.close();
  });

  it("selects and excludes ids in every form SQLite stores: a bulk write never takes an excluded row", async () => {
    const database = new Database(":memory:");
    database.exec(`create table keyed (d text primary key); insert into keyed values ('2.0'), ('1.0e-05'), ('3'), ('${FINE}'); create table typed (d numeric primary key); insert into typed values (2), (0.00001), (3); create view plain as select d * 1 as d from typed`);
    const wire = [["2", "0.00001", "3", FINE], ["2", "0.00001", "3"], ["2", "0.00001", "3"]];
    for (const [index, table] of ["keyed", "typed", "plain"].entries()) {
      const query = createKyselyGridQuery({ db: new Kysely({ dialect: new SqliteDialect({ database }) }), table, dialect: "sqlite", columns: defineColumnMap({ d: { type: "number", numeric: "decimal", primaryKey: true } }) });
      const ids = wire[index]!;
      for (const id of ids) {
        expect(await query.selection({ selection: { mode: "ids", ids: [id], excludedIds: [] } })).toEqual({ count: 1 });
        const rest = await query.selection({ selection: { mode: "allMatching", ids: [], excludedIds: [id], spec: {} }, include: "ids" });
        expect([rest.count, rest.ids?.includes(id)]).toEqual([ids.length - 1, false]);
      }
    }
    database.close();
  });

  it("excludes a key text with trailing zeros, and selects by the key index", async () => {
    const database = new Database(":memory:");
    database.exec("create table keyed (d text primary key); insert into keyed values ('2.50'), ('100'), ('1.0e+20'), ('7')");
    const keyed = sqliteTable("keyed", { d: sqliteText("d").primaryKey() });
    const db = drizzleSqlite(database);
    const query = createDrizzleGridQuery<{ d: number }>({ db, table: keyed, columns: defineColumnMap({ d: { type: "number", numeric: "decimal", primaryKey: true } }) });
    const excluded = { selection: { mode: "allMatching", ids: [], excludedIds: ["2.5", "100", "100000000000000000000"], spec: {} } };
    expect(await query.selection({ ...excluded, include: "ids" })).toMatchObject({ count: 1, ids: ["7"] });
    const plan = query.selectionPlan({ selection: { mode: "ids", ids: ["7", "100"], excludedIds: [] } });
    const { sql, params } = db.select().from(keyed).where(query.where(plan)).toSQL();
    expect(JSON.stringify(database.prepare(`explain query plan ${sql}`).all(...params))).toContain("SEARCH keyed USING COVERING INDEX");
    database.close();
  });

  it("compares a computed view column, which has no type, as numbers", () =>
    withRows("create table base (id integer primary key, d numeric); insert into base values (1, 1), (2, 1.1), (3, 5), (4, 0.00000013); create view fine as select id, d * 3 as d from base", async (fetchRows) => {
      const keys = await keysOf(fetchRows);
      expect(keys).toEqual([1.3e-7 * 3, 3, 1.1 * 3, 15]);
      for (const [index, id] of [4, 1, 2, 3].entries()) expect(await opened(fetchRows, keys[index])).toEqual([id]);
      expect(await filtered(fetchRows, "equals", "3.3000000000000003")).toEqual([2]);
      expect(await filtered(fetchRows, "gt", "3.2")).toEqual([2, 3]);
      expect(await filtered(fetchRows, "isAnyOf", ["3", "15"])).toEqual([1, 3]);
    }));
});
