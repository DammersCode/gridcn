import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import { columnsFromDrizzleTable } from "./columns";

const items = sqliteTable("items", { id: integer("id").primaryKey(), name: text("name").notNull() });

describe("columnsFromDrizzleTable overrides", () => {
  it("treats an override key set to undefined like an omitted key", () => {
    const omitted = columnsFromDrizzleTable(items, { pick: ["id", "name"], overrides: { name: { searchable: true } } });
    const undefinedKeys = columnsFromDrizzleTable(items, { pick: ["id", "name"], overrides: { name: { searchable: true, type: undefined, required: undefined } } });
    expect(undefinedKeys.byId.get("name")).toEqual(omitted.byId.get("name"));
    expect(undefinedKeys.byId.get("name")).toMatchObject({ type: "text", required: true });
  });
});
