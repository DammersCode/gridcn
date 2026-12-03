import { int, mysqlTable } from "drizzle-orm/mysql-core";
import { integer, sqliteTable } from "drizzle-orm/sqlite-core";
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

describe("createDrizzleGridQuery selection", () => {
  it("selection() rejects mode tree with `unsupported`", async () => {
    const items = sqliteTable("items", { id: integer("id").primaryKey() });
    const columns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true } });
    const query = createDrizzleGridQuery({ db: { select: () => ({}) }, table: items, columns });
    await expect(query.selection({ selection: { mode: "tree", all: false, checkedIds: ["1"], uncheckedIds: [], exactIds: [], mixedIds: [], count: null, spec: {} } })).rejects.toMatchObject({ code: "unsupported", path: ["selection", "mode"] });
  });
});
