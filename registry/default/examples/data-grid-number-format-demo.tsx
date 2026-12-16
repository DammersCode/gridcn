"use client";

import { useState, type ReactNode } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

type Product = { id: string; name: string; stock: number; price: number; discount: number };

// Pinned locales render the same text on the server and in every browser.
export const numberFormatDemoColumns = defineColumns<Product>()([
  { id: "name", header: "Product", accessorKey: "name", width: 160, flex: 1 },
  { id: "stock", header: "Stock", accessorKey: "stock", type: "number", width: 90 },
  {
    id: "price",
    header: "Price",
    accessorKey: "price",
    type: "number",
    options: { format: { style: "currency", currency: "EUR" }, locale: "de-DE", decimals: 2 },
    width: 120,
  },
  {
    id: "discount",
    header: "Discount",
    accessorKey: "discount",
    type: "number",
    options: { format: { style: "percent" }, locale: "en-US", editAsPercent: true, min: 0, max: 1 },
    width: 110,
  },
]);

const INITIAL: Product[] = [
  { id: "p1", name: "Desk lamp", stock: 42, price: 49.9, discount: 0.1 },
  { id: "p2", name: "Office chair", stock: 7, price: 1234.56, discount: 0.25 },
  { id: "p3", name: "Notebook", stock: 1250, price: 3.5, discount: 0 },
  { id: "p4", name: "Monitor arm", stock: 18, price: 89, discount: 0.07 },
];

/**
 * Paste `1.234,56 €` into a Price cell, select a Discount cell and type `15` then Enter to store 15%, then copy that cell to see the stored `0.15`.
 */
export default function DataGridNumberFormatDemo(): ReactNode {
  const [data, setData] = useState<readonly Product[]>(INITIAL);
  return (
    <div className="h-[220px] w-full overflow-hidden rounded-md border border-border">
      <DataGridProvider data={data} onDataChange={setData} columns={numberFormatDemoColumns} getRowId={(row) => row.id}>
        <DataGridRoot aria-label="Products" className="h-full rounded-none border-none">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}
