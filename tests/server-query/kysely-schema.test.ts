import { PGlite } from "@electric-sql/pglite";
import { Kysely, PGliteDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { createKyselyGridQuery } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";

let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create schema app; create table app.items (id integer primary key, name text); insert into app.items values (1, 'a'), (2, 'b');");
}, 60_000);
afterAll(() => pg.close());

describe("createKyselyGridQuery table", () => {
  it("reads a schema-qualified table name", async () => {
    const columns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true }, name: { type: "text" } });
    const query = createKyselyGridQuery({ db: new Kysely({ dialect: new PGliteDialect({ pglite: pg }) }) as never, table: "app.items", dialect: "pg", columns, rowCount: "always" });
    await expect(query.fetchRows({ spec: { sorts: [{ columnId: "id", direction: "asc" }] }, start: 0, end: 10 })).resolves.toEqual({ rows: [{ id: 1, name: "a" }, { id: 2, name: "b" }], totalRowCount: 2 });
  });
});
