"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  useDataGridActions,
  type CellPatch,
  type UpdateCellsVerdict,
} from "@/registry/default/blocks/data-grid/data-grid";

type Stock = { id: string; sku: string; onHand: number; price: number };

const columns = defineColumns<Stock>()([
  { id: "sku", header: "SKU", accessorKey: "sku", type: "text", width: 110 },
  { id: "onHand", header: "On hand", accessorKey: "onHand", type: "number", width: 100, validate: (value) => (typeof value === "number" && value < 0 ? "Stock cannot be negative" : null) },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 100, options: { decimals: 2 } },
  { id: "value", header: "Stock value", accessorFn: (row) => Math.round(row.onHand * row.price * 100) / 100, type: "number", width: 120, flex: 1, options: { decimals: 2 } },
] as const);

const ROWS: Stock[] = [
  { id: "s1", sku: "LMP-200", onHand: 42, price: 39.5 },
  { id: "s2", sku: "CHR-410", onHand: 8, price: 189 },
  { id: "s3", sku: "DSK-120", onHand: 15, price: 349 },
  { id: "s4", sku: "ARM-075", onHand: 23, price: 74.9 },
];

type Batch = { label: string; patches: { patch: CellPatch; note: string }[] };

const BATCHES: Batch[] = [
  {
    label: "Push a clean batch",
    patches: [
      { patch: { rowId: "s1", columnId: "onHand", value: 40 }, note: "LMP-200 on hand 40" },
      { patch: { rowId: "s2", columnId: "price", value: 179 }, note: "CHR-410 price 179" },
    ],
  },
  {
    label: "Push a mixed batch",
    patches: [
      { patch: { rowId: "s3", columnId: "onHand", value: 14 }, note: "DSK-120 on hand 14" },
      { patch: { rowId: "s9", columnId: "onHand", value: 5 }, note: "row s9 is not in data" },
      { patch: { rowId: "s1", columnId: "weight", value: 2 }, note: "column weight does not exist" },
      { patch: { rowId: "s4", columnId: "value", value: 0 }, note: "Stock value has no setValue" },
      { patch: { rowId: "s2", columnId: "onHand", value: -3 }, note: "validate rejects -3" },
      { patch: { rowId: "s4", columnId: "sku", value: "ARM-075" }, note: "same value as the cell" },
    ],
  },
];

function PushButtons({ onVerdict }: { onVerdict: (batch: Batch, verdict: UpdateCellsVerdict) => void }): ReactNode {
  const actions = useDataGridActions();
  return (
    <div className="flex flex-wrap gap-2">
      {BATCHES.map((batch) => (
        <Button key={batch.label} type="button" variant="outline" size="sm" onClick={() => onVerdict(batch, actions.updateCells(batch.patches.map(({ patch }) => patch), { source: "stream" }))}>
          {batch.label}
        </Button>
      ))}
    </div>
  );
}

/** Pushes two batches with `updateCells` and shows the verdict: `applied`, and each skipped patch with its `patchIndex` and `reason`. */
export default function DataGridPushVerdictDemo(): ReactNode {
  const [result, setResult] = useState<{ batch: Batch; verdict: UpdateCellsVerdict } | null>(null);
  return (
    <div className="flex w-full flex-col gap-2">
      <DataGridProvider defaultData={ROWS} columns={columns} readOnly>
        <PushButtons onVerdict={(batch, verdict) => setResult({ batch, verdict })} />
        <DataGridRoot aria-label="Stock" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
      <div role="status" aria-label="Verdict" className="rounded-md border border-border p-2 text-sm">
        {result === null ? (
          <span className="text-muted-foreground">Push a batch to read its verdict.</span>
        ) : (
          <>
            <p className="m-0 font-medium">
              applied: {result.verdict.applied} · skipped: {result.verdict.skipped.length}
            </p>
            <ul className="m-0 list-none p-0 font-mono text-xs text-muted-foreground">
              {result.verdict.skipped.map((skip) => (
                <li key={skip.patchIndex}>
                  patch {skip.patchIndex}: {skip.reason} ({result.batch.patches[skip.patchIndex]?.note})
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
