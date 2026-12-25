import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type Database from "better-sqlite3";
import { drizzle as drizzleSqlite } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { bigint, integer, pgTable, text } from "drizzle-orm/pg-core";
import { integer as sqliteInteger, sqliteTable, text as sqliteText } from "drizzle-orm/sqlite-core";
import { Kysely, PGliteDialect, SqliteDialect } from "kysely";
import { type ColumnSpec, type QueryLimits, type RowCountMode, defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";
import { createKyselyGridQuery } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";
import { createPrismaGridQuery } from "@/registry/default/blocks/data-grid-server-query-prisma/data-grid-server-query-prisma";
import { type SupabaseClientLike, createSupabaseGridQuery } from "@/registry/default/blocks/data-grid-server-query-supabase/data-grid-server-query-supabase";
import { captureSupabase } from "../server-query-supabase/capture-supabase";
import type { Engine } from "./fixture";
import { PROVIDER, connectPrisma, prismaColumns, sqliteFile } from "./prisma/engines";

export type TreeRow = { id: number; parent: number | null; name: string; qty: number; tenantId: number };
export type DocRow = { k: string; parent: string | null; name: string };
export type TreeAnswer = { rows: (Record<string, unknown> & { childCount: number })[]; totalRowCount?: number | null; hasMore?: boolean };
type TreeOptions = { rowScope?: boolean; rowCount?: RowCountMode; limits?: QueryLimits };
type TreeQuery = { fetchRows(input: unknown, options?: { context?: unknown }): Promise<TreeAnswer> };
export type TreeHarness = { name: string; engine: Engine; treeFilter: boolean; items(options?: TreeOptions): TreeQuery; docs(): TreeQuery };

export const ITEM_SPECS = {
  id: { type: "number", numeric: "int8", primaryKey: true },
  parentId: { type: "number", numeric: "int8", field: "parent", parentKey: true },
  name: { type: "text", searchable: true },
  qty: { type: "number", numeric: "int4" },
  tenantId: { type: "number", numeric: "int4", serverOnly: true },
} satisfies Record<string, ColumnSpec>;
const DOC_SPECS = {
  k: { type: "text", primaryKey: true },
  parentId: { type: "text", field: "parent", parentKey: true },
  name: { type: "text", searchable: true },
} satisfies Record<string, ColumnSpec>;

const pgItems = pgTable("tree_items", { id: bigint("id", { mode: "number" }).primaryKey(), parent: bigint("parent", { mode: "number" }), name: text("name"), qty: integer("qty"), tenantId: integer("tenantId").notNull() });
const pgDocs = pgTable("tree_docs", { k: text("k").primaryKey(), parent: text("parent"), name: text("name") });
const sqliteItems = sqliteTable("tree_items", { id: sqliteInteger("id").primaryKey(), parent: sqliteInteger("parent"), name: sqliteText("name"), qty: sqliteInteger("qty"), tenantId: sqliteInteger("tenantId").notNull() });
const sqliteDocs = sqliteTable("tree_docs", { k: sqliteText("k").primaryKey(), parent: sqliteText("parent"), name: sqliteText("name") });

const DDL = (int8: string) => `create table tree_items (id ${int8} primary key, parent ${int8}, name text, qty integer, "tenantId" integer not null); create index on_parent on tree_items (parent); create table tree_docs (k text primary key, parent text, name text);`;
export const GRID_SQL = readFileSync(join(process.cwd(), "registry/default/blocks/data-grid-server-query-supabase/grid-query.sql"), "utf8");
const wrapper = (fn: string, table: string, allowed: string) =>
  `create function public.${fn}(plan jsonb) returns jsonb language sql stable security invoker as $$ select gridcn.grid_query('public.${table}'::pg_catalog.regclass, array[${allowed}]::pg_catalog.text[], plan) $$;`;

/** A client that runs the grid function on PGlite, as PostgREST's RPC would. A REST read of a tree has no answer here. */
function functionClient(pg: PGlite): SupabaseClientLike {
  const rest = captureSupabase().client;
  const rpc = (fn: string, { plan }: { plan: unknown }) => {
    const run = pg.query<{ r: unknown }>(`select public.${fn}($1::jsonb) as r`, [JSON.stringify(plan)]).then(
      (result) => ({ data: result.rows[0]!.r, error: null }),
      (error: unknown) => ({ data: null, error: { message: (error as Error).message } }),
    );
    return Object.assign(run, { abortSignal: () => run });
  };
  return { from: (relation: string) => rest.from(relation), rpc };
}

const scopeOf = (options: TreeOptions) => (options.rowScope ? (context: { tenantId: number }) => ({ tenantId: context.tenantId }) : undefined);
type Rows = Record<string, unknown>;
type Tenant = { tenantId: number };

export type TreeDatabases = {
  harnesses: TreeHarness[];
  sqlite: Database.Database;
  pg: PGlite;
  /** Replaces the rows of both databases. */
  load(items: readonly TreeRow[], docs?: readonly DocRow[]): Promise<void>;
  close(): Promise<void>;
};

/** The four adapters over one SQLite file and one PGlite, which every harness of an engine shares. */
export async function openTrees(): Promise<TreeDatabases> {
  const file = sqliteFile();
  file.database.exec(DDL("integer"));
  const pg = new PGlite();
  await pg.exec(`${DDL("bigint")} create role anon nologin; create role authenticated nologin;`);
  await pg.exec(GRID_SQL);
  await pg.exec(`${wrapper("tree_items_grid", "tree_items", "'id','parent','name','qty','tenantId'")} ${wrapper("tree_docs_grid", "tree_docs", "'k','parent','name'")}`);
  const prisma = { sqlite: await connectPrisma({ file: file.file }), pg: await connectPrisma({ pglite: pg }) };
  const kysely = { sqlite: new Kysely<never>({ dialect: new SqliteDialect({ database: file.database }) }), pg: new Kysely<never>({ dialect: new PGliteDialect({ pglite: pg }) }) };
  const drizzle = { sqlite: drizzleSqlite(file.database), pg: drizzlePglite(pg) };
  const itemColumns = defineColumnMap(ITEM_SPECS);
  const docColumns = defineColumnMap(DOC_SPECS);
  const harnesses = (["sqlite", "pg"] as const).flatMap((engine): TreeHarness[] => {
    const tables = engine === "pg" ? { items: pgItems, docs: pgDocs } : { items: sqliteItems, docs: sqliteDocs };
    const { client, Prisma } = prisma[engine];
    const common = (options: TreeOptions) => ({ rowScope: scopeOf(options), rowCount: options.rowCount, limits: options.limits });
    return [
      {
        name: `drizzle ${engine}`, engine, treeFilter: true,
        items: (options = {}) => createDrizzleGridQuery<Rows, Tenant>({ db: drizzle[engine], table: tables.items, columns: itemColumns, ...common(options) }) as never,
        docs: () => createDrizzleGridQuery({ db: drizzle[engine], table: tables.docs, columns: docColumns }) as never,
      },
      {
        name: `kysely ${engine}`, engine, treeFilter: true,
        items: (options = {}) => createKyselyGridQuery<Rows, Tenant>({ db: kysely[engine], table: "tree_items", dialect: engine, columns: itemColumns, ...common(options) }) as never,
        docs: () => createKyselyGridQuery({ db: kysely[engine], table: "tree_docs", dialect: engine, columns: docColumns }) as never,
      },
      {
        name: `prisma ${engine}`, engine, treeFilter: false,
        items: (options = {}) => createPrismaGridQuery<Rows, Tenant>({ model: client.treeItem, provider: PROVIDER[engine], columns: prismaColumns(Prisma["TreeItemScalarFieldEnum"]!, ITEM_SPECS), ...common(options) }) as never,
        docs: () => createPrismaGridQuery({ model: client.treeDoc, provider: PROVIDER[engine], columns: prismaColumns(Prisma["TreeDocScalarFieldEnum"]!, DOC_SPECS, ["k"]) }) as never,
      },
    ];
  });
  const supabase = functionClient(pg);
  harnesses.push({
    name: "supabase pg", engine: "pg", treeFilter: true,
    items: (options = {}) => createSupabaseGridQuery<Rows, Tenant>({ client: supabase, table: "tree_items", rpc: "tree_items_grid", columns: itemColumns, rowScope: scopeOf(options), rowCount: options.rowCount, limits: options.limits }) as never,
    docs: () => createSupabaseGridQuery({ client: supabase, table: "tree_docs", rpc: "tree_docs_grid", columns: docColumns }) as never,
  });
  return {
    harnesses,
    sqlite: file.database,
    pg,
    load: async (items, docs = []) => {
      file.database.exec("delete from tree_items; delete from tree_docs");
      const item = file.database.prepare("insert into tree_items values (?, ?, ?, ?, ?)");
      const doc = file.database.prepare("insert into tree_docs values (?, ?, ?)");
      file.database.transaction(() => {
        for (const row of items) item.run(row.id, row.parent, row.name, row.qty, row.tenantId);
        for (const row of docs) doc.run(row.k, row.parent, row.name);
      })();
      await pg.exec("delete from tree_items; delete from tree_docs");
      await pg.query("insert into tree_items select * from unnest($1::int8[], $2::int8[], $3::text[], $4::int4[], $5::int4[])", [items.map((r) => r.id), items.map((r) => r.parent), items.map((r) => r.name), items.map((r) => r.qty), items.map((r) => r.tenantId)]);
      await pg.query("insert into tree_docs select * from unnest($1::text[], $2::text[], $3::text[])", [docs.map((r) => r.k), docs.map((r) => r.parent), docs.map((r) => r.name)]);
    },
    close: async () => {
      await prisma.sqlite.close();
      await prisma.pg.close();
      await pg.close();
      file.remove();
    },
  };
}
