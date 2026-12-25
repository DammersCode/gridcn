// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import Database from "better-sqlite3";
import { drizzle as drizzleSqlite } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { alias as pgAlias, integer, pgSchema, text } from "drizzle-orm/pg-core";
import { alias as sqliteAlias, integer as sqliteInteger, sqliteTable, text as sqliteText } from "drizzle-orm/sqlite-core";
import { Kysely, PGliteDialect, SqliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ColumnSpec, defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";
import { createKyselyGridQuery } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";
import type { TreeAnswer } from "./tree-engines";

type Query = { fetchRows(input: unknown): Promise<unknown> };
let pg: PGlite;
let sqlite: Database.Database;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create type mood as enum ('low', 'mid', 'high')");
  sqlite = new Database(":memory:");
}, 60_000);
afterAll(async () => {
  sqlite.close();
  await pg.close();
});

const columnsOf = (key: ColumnSpec) => defineColumnMap({ id: { ...key, primaryKey: true }, parentId: { ...key, field: "parent", parentKey: true }, name: { type: "text", searchable: true } });
const list = async (query: Query, parentId: string | null, searchText = "") => ((await query.fetchRows({ spec: { searchText, sorts: [{ columnId: "name", direction: "asc" }] }, tree: { parentId }, start: 0, end: 10 })) as TreeAnswer).rows;
const shape = (rows: TreeAnswer["rows"]) => rows.map((row) => [row["name"], row.childCount]);

/** A root, its child, and the child's child, whose name alone holds `needle`. */
async function expectTree(query: Query, unknown: string): Promise<void> {
  for (const search of ["", "needle"]) {
    const [root] = await list(query, null, search);
    expect(root).toMatchObject({ name: "root", childCount: 1 });
    const [child] = await list(query, String(root!["id"]), search);
    expect(child).toMatchObject({ name: "child", childCount: 1 });
    expect(shape(await list(query, String(child!["id"]), search))).toEqual([["needle", 0]]);
  }
  expect(await list(query, unknown)).toEqual([]);
}

const UUIDS = ["0c5f2a1e-0000-4000-8000-000000000001", "0c5f2a1e-0000-4000-8000-000000000002", "0c5f2a1e-0000-4000-8000-000000000003"];
const PG_KEYS: [string, string, ColumnSpec, string[], string][] = [
  ["uuid", "uuid", { type: "text", native: "uuid" }, UUIDS, "not a uuid"],
  ["enum", "mood", { type: "select", native: "enum", choices: ["low", "mid", "high"] }, ["low", "mid", "high"], "nope"],
  ["numeric", "numeric(10,2)", { type: "number", numeric: "decimal", scale: 2 }, ["1", "2.5", "3"], "9"],
  ["real", "real", { type: "number", numeric: "float" }, ["0.1", "0.3", "0.7"], "0.2"],
  ["char", "char(10)", { type: "text" }, ["a", "b", "c"], "a\0"],
  ["varchar", "varchar(20)", { type: "text" }, ["01", "1", "'x"], "2"],
];
const SQLITE_KEYS: [string, string, ColumnSpec, string[], string][] = [
  ["uuid", "text", { type: "text", native: "uuid" }, UUIDS, "not a uuid"],
  ["decimal text", "text", { type: "number", numeric: "decimal" }, ["1", "2.5", "3"], "9"],
  ["real", "real", { type: "number", numeric: "float" }, ["0.1", "0.3", "0.7"], "0.2"],
];

describe("tree requests by key type", () => {
  it.each(PG_KEYS)("a PostgreSQL %s key", async (name, type, key, [root, child, grandchild], unknown) => {
    const table = `keys_${name}`;
    await pg.exec(`create table ${table} (id ${type} primary key, parent ${type}, name text)`);
    await pg.query(`insert into ${table} values ($1, null, 'root'), ($2, $1, 'child'), ($3, $2, 'needle')`, [root, child, grandchild]);
    await expectTree(createKyselyGridQuery({ db: new Kysely<never>({ dialect: new PGliteDialect({ pglite: pg }) }), table, dialect: "pg", columns: columnsOf(key) }), unknown);
  });

  it.each(SQLITE_KEYS)("a SQLite %s key", async (name, type, key, [root, child, grandchild], unknown) => {
    const table = `keys_${name.replace(" ", "_")}`;
    sqlite.exec(`create table ${table} (id ${type} primary key, parent ${type}, name text)`);
    sqlite.prepare(`insert into ${table} values (@root, null, 'root'), (@child, @root, 'child'), (@grandchild, @child, 'needle')`).run({ root, child, grandchild });
    await expectTree(createKyselyGridQuery({ db: new Kysely<never>({ dialect: new SqliteDialect({ database: sqlite }) }), table, dialect: "sqlite", columns: columnsOf(key) }), unknown);
  });
});

it("counts the children of a SQLite decimal id over both of its stored forms", async () => {
  sqlite.exec("create table forms (id text primary key, parent text, name text); insert into forms values ('2', null, 'root'), ('3', null, 'root 3'), ('4', '2', 'a'), ('5', 2.0, 'b'), ('6', '3', 'c')");
  const query = createKyselyGridQuery({ db: new Kysely<never>({ dialect: new SqliteDialect({ database: sqlite }) }), table: "forms", dialect: "sqlite", columns: columnsOf({ type: "number", numeric: "decimal" }) });
  expect(shape(await list(query, null))).toEqual([["root", 2], ["root 3", 1]]);
  expect(shape(await list(query, "2"))).toEqual([["a", 0], ["b", 0]]);
});

describe("a Drizzle table under another name", () => {
  const key: ColumnSpec = { type: "number", numeric: "int4" };

  it("reads an aliased table of a PostgreSQL schema", async () => {
    const tasks = pgSchema("work").table("tasks", { id: integer("id").primaryKey(), parent: integer("parent"), name: text("name") });
    await pg.exec("create schema work; create table work.tasks (id int4 primary key, parent int4, name text); insert into work.tasks values (1, null, 'root'), (2, 1, 'child'), (3, 2, 'needle')");
    for (const table of [tasks, pgAlias(tasks, "t")]) await expectTree(createDrizzleGridQuery({ db: drizzlePglite(pg), table, columns: columnsOf(key) }), "9");
  });

  it("reads an aliased SQLite table", async () => {
    const tasks = sqliteTable("tasks", { id: sqliteInteger("id").primaryKey(), parent: sqliteInteger("parent"), name: sqliteText("name") });
    sqlite.exec("create table tasks (id integer primary key, parent integer, name text); insert into tasks values (1, null, 'root'), (2, 1, 'child'), (3, 2, 'needle')");
    for (const table of [tasks, sqliteAlias(tasks, "t")]) await expectTree(createDrizzleGridQuery({ db: drizzleSqlite(sqlite), table, columns: columnsOf(key) }), "9");
  });
});
