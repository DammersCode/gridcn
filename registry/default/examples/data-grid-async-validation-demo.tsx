"use client";

import { useState, type ReactNode } from "react";
import { DataGrid, defineColumns, type GridValidationErrorEvent, type StandardSchemaV1 } from "@/registry/default/blocks/data-grid/data-grid";

type Product = { id: string; name: string; sku: string; requested: string };

const TAKEN_SKUS = new Set(["SKU-001", "SKU-002"]);

/** Stands in for a server check with about 800 ms of latency. */
function isSkuFree(sku: string): Promise<boolean> {
  return new Promise((resolve) => setTimeout(() => resolve(!TAKEN_SKUS.has(sku)), 800));
}

/** A Standard Schema whose `validate` returns a promise, so the grid waits for each verdict. */
export const skuSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "gridcn-demo",
    validate: async (value: unknown) => {
      const sku = String(value).trim();
      return (await isSkuFree(sku)) ? { value: sku } : { issues: [{ message: "Already in use" }] };
    },
  },
} satisfies StandardSchemaV1<string>;

const columns = defineColumns<Product>()([
  { id: "name", header: "Product", accessorKey: "name", type: "text", width: 160, flex: 2 },
  { id: "sku", header: "SKU", accessorKey: "sku", type: "text", validate: skuSchema, width: 120, flex: 1 },
  { id: "requested", header: "Requested SKU", accessorKey: "requested", type: "text", readOnly: true, width: 140, flex: 1 },
] as const);

const seedRows: Product[] = [
  { id: "p-1", name: "Desk lamp", sku: "SKU-101", requested: "SKU-001" },
  { id: "p-2", name: "Office chair", sku: "SKU-102", requested: "SKU-201" },
  { id: "p-3", name: "Monitor arm", sku: "SKU-103", requested: "SKU-002" },
  { id: "p-4", name: "Cable tray", sku: "SKU-104", requested: "SKU-202" },
  { id: "p-5", name: "Footrest", sku: "SKU-105", requested: "SKU-203" },
  { id: "p-6", name: "Whiteboard", sku: "SKU-106", requested: "SKU-204" },
];

/** One async SKU check: a single edit waits with the input read-only, and a paste commits only after every verdict is in. */
export default function DataGridAsyncValidationDemo(): ReactNode {
  const [rejected, setRejected] = useState("No paste was rejected.");
  const onValidationError = (event: GridValidationErrorEvent) => setRejected(`The last ${event.source} dropped ${event.rejected.length} ${event.rejected.length === 1 ? "cell" : "cells"}.`);

  return (
    <div className="flex w-full flex-col gap-3">
      <p className="text-sm text-muted-foreground">SKU-001 and SKU-002 are taken. Type one into a SKU cell, or copy the Requested SKU column and paste it onto the SKU column.</p>
      <DataGrid
        aria-label="Products"
        className="h-72 w-full"
        defaultData={seedRows}
        columns={columns}
        getRowId={(row) => row.id}
        onValidationError={onValidationError}
      />
      <p className="text-sm" aria-live="polite">
        {rejected}
      </p>
    </div>
  );
}
