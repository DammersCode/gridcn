"use client";

import { useRef, type ReactNode } from "react";
import {
  DataGrid,
  defineColumns,
  type ClipboardCopyCtx,
  type ClipboardPasteCtx,
} from "@/registry/default/blocks/data-grid/data-grid";

type Product = { id: string; name: string; price: number | null };

const products: Product[] = [
  { id: "p-1", name: "Ballpoint pen", price: 1.5 },
  { id: "p-2", name: "Spiral notebook", price: 4.25 },
  { id: "p-3", name: "Stapler", price: 12.9 },
  { id: "p-4", name: "Desk lamp", price: 34 },
];

const columns = defineColumns<Product>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 180, flex: 1 },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 120 },
] as const);

function copyText(_value: unknown, { column, text }: ClipboardCopyCtx<Product>): string {
  return column.id === "price" && text !== "" ? `$${text}` : text;
}

function pasteValue(text: string, ctx: ClipboardPasteCtx<Product>): unknown {
  return ctx.fromText(ctx.column.id === "price" ? text.replace("$", "") : text);
}

const trimCells = ({ cells }: { cells: string[][] }): string[][] => cells.map((row) => row.map((cell) => cell.trim()));

/** `processCellForClipboard` writes prices with a `$`, `processCellFromClipboard` reads it back, and `processPaste` trims every pasted cell. */
export default function DataGridClipboardProcessDemo(): ReactNode {
  const nextId = useRef(5);
  const createRow = (): Product => ({ id: `p-${nextId.current++}`, name: "", price: null });

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Copy a price and paste it into the box: it reads $1.5. Type $8.75 in the box, copy it, and paste it into a price. A paste below the last row adds rows.
      </p>
      <textarea aria-label="Scratch pad" rows={2} className="rounded-md border border-border bg-background p-2 font-mono text-sm" />
      <DataGrid
        aria-label="Products"
        className="h-[220px] w-full"
        defaultData={products}
        columns={columns}
        processCellForClipboard={copyText}
        processCellFromClipboard={pasteValue}
        processPaste={trimCells}
        createRow={createRow}
      />
    </div>
  );
}
