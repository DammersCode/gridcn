import { int, mysqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createDrizzleGridQuery } from "./create-drizzle-grid-query";

describe("createDrizzleGridQuery dialects", () => {
  it("throws at creation for a table of a dialect other than PostgreSQL and SQLite", () => {
    const items = mysqlTable("items", { id: int("id").primaryKey() });
    const columns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true } });
    expect(() => createDrizzleGridQuery({ db: { select: () => ({}) }, table: items, columns })).toThrow(/PostgreSQL or SQLite/);
  });
});
