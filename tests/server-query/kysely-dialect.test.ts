import { describe, expect, it } from "vitest";
import { defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { sql } from "kysely";
import { createKyselyGridQuery, type KyselyFragment } from "@/registry/default/blocks/data-grid-server-query-kysely/data-grid-server-query-kysely";

const columns = defineColumnMap({ id: { type: "number", numeric: "int4", primaryKey: true } });

describe("createKyselyGridQuery dialect", () => {
  it("refuses a dialect other than pg or sqlite", () => {
    for (const dialect of ["postgres", "mysql", undefined]) expect(() => createKyselyGridQuery({ db: {} as never, table: "items", dialect: dialect as never, columns })).toThrow(/dialect/);
    expect(() => createKyselyGridQuery({ db: {} as never, table: "items", dialect: "sqlite", columns })).not.toThrow();
  });
});

describe("createKyselyGridQuery selection", () => {
  it("selection() rejects mode tree with `unsupported`", async () => {
    const query = createKyselyGridQuery({ db: {} as never, table: "items", dialect: "sqlite", columns });
    await expect(query.selection({ selection: { mode: "tree", all: false, checkedIds: ["1"], uncheckedIds: [], exactIds: [], mixedIds: [], count: null, spec: {} } })).rejects.toMatchObject({ code: "unsupported", path: ["selection", "mode"] });
  });
});
// compile-time: the where fragment of `apply` has a public name
export const fragment: KyselyFragment = sql`1 = 1`;
