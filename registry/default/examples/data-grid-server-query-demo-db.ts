import { PGlite } from "@electric-sql/pglite";
import { boolean, date, integer, pgTable, text } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import type { SQL } from "drizzle-orm";
import type { ApplyChange } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { DEALERSHIPS, MAKES, REGIONS, generateSales } from "./sales-data";
import { columnsFromDrizzleTable, createDrizzleGridQuery } from "@/registry/default/blocks/data-grid-server-query-drizzle/data-grid-server-query-drizzle";

/** One car sold by a dealership. */
export type QueryDemoRow = {
  id: number;
  soldOn: string;
  region: string;
  dealership: string;
  salesperson: string;
  make: string;
  model: string;
  customer: string;
  price: number;
  discount: number;
  financed: boolean;
};
export type LoggedQuery = { sql: string; params: unknown[] };

const carSales = pgTable("car_sales", {
  id: integer("id").primaryKey(),
  soldOn: date("sold_on", { mode: "string" }).notNull(),
  region: text("region").notNull(),
  dealership: text("dealership").notNull(),
  salesperson: text("salesperson").notNull(),
  make: text("make").notNull(),
  model: text("model").notNull(),
  customer: text("customer").notNull(),
  price: integer("price").notNull(),
  discount: integer("discount").notNull(),
  financed: boolean("financed").notNull(),
});

const ROW_COUNT = 5000;

/** Opens an in-browser PostgreSQL, seeds it with 5,000 fictional car sales, and wires the query layer to it. Every statement the layer runs goes to `onQuery`. */
export async function createQueryDemo(onQuery: (entry: LoggedQuery) => void) {
  const pg = new PGlite();
  try {
    await pg.exec(
      "create table car_sales (id integer primary key, sold_on date not null, region text not null, dealership text not null, salesperson text not null, make text not null, model text not null, customer text not null, price integer not null, discount integer not null, financed boolean not null)",
    );
    const sales = generateSales(ROW_COUNT).map(({ soldOn, ...sale }, index) => ({ ...sale, id: index + 1, sold_on: soldOn }));
    await pg.query("insert into car_sales select * from json_populate_recordset(null::car_sales, $1)", [JSON.stringify(sales)]);
  } catch (error) {
    await pg.close();
    throw error;
  }
  const db = drizzle(pg, { logger: { logQuery: (sql, params) => onQuery({ sql, params }) } });
  const pick = ["id", "soldOn", "region", "dealership", "salesperson", "make", "model", "customer", "price", "discount", "financed"] as const;
  const columns = columnsFromDrizzleTable(carSales, {
    pick: [...pick],
    overrides: {
      customer: { searchable: true },
      salesperson: { searchable: true },
      model: { searchable: true },
      region: { type: "select", choices: REGIONS },
      dealership: { type: "select", choices: DEALERSHIPS },
      make: { type: "select", choices: MAKES },
      price: { aggregate: "sum" },
    },
  });
  const query = createDrizzleGridQuery<QueryDemoRow>({ db, table: carSales, columns });
  // A cursor needs a bounded key on every sortable text and select column, and the save checks read the same bounds.
  const bounded = columnsFromDrizzleTable(carSales, {
    pick: [...pick],
    overrides: {
      customer: { searchable: true, maxLength: 40 },
      salesperson: { searchable: true, maxLength: 40 },
      model: { searchable: true, maxLength: 20 },
      region: { type: "select", choices: REGIONS, maxLength: 10 },
      dealership: { type: "select", choices: DEALERSHIPS, maxLength: 40 },
      make: { type: "select", choices: MAKES, maxLength: 20 },
      price: { aggregate: "sum" },
    },
  });
  const boundedQuery = createDrizzleGridQuery<QueryDemoRow>({ db, table: carSales, columns: bounded });
  const cursorQuery = createDrizzleGridQuery<QueryDemoRow>({ db, table: carSales, columns: bounded, paging: "cursor" });
  const applyWrites: ApplyChange<SQL> = (change) =>
    db.transaction(async (tx) => {
      if (change.inserts.length > 0 || change.deletes.length > 0 || change.moves.length > 0) throw new Error("The demo saves updates only");
      const updates: number[] = [];
      for (const write of change.updates) updates.push((await tx.update(carSales).set(write.values).where(write.where).returning({ id: carSales.id })).length);
      return { updates, deletes: [], moves: [] };
    });
  return { query, boundedQuery, cursorQuery, applyWrites, columns, total: ROW_COUNT, close: () => pg.close() };
}
