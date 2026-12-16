/** Compile-time-only check: every Drizzle database kind has the shape the adapter calls, so its one downcast holds. */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import type { DrizzleDatabase } from "./data-grid-server-query-drizzle";
import type { DrizzleQueryDatabase } from "./create-drizzle-grid-query";

declare const pglite: PgliteDatabase;
declare const nodePg: NodePgDatabase<{ users: never }>;
declare const sqlite: BetterSQLite3Database;
declare const transaction: PgTransaction<PgQueryResultHKT>;

export const databases: DrizzleQueryDatabase[] = [pglite, nodePg, sqlite, transaction];
export const option: DrizzleDatabase = pglite;
declare const queryDatabase: DrizzleQueryDatabase;
export const queryDatabaseIsADrizzleDatabase: DrizzleDatabase = queryDatabase;
