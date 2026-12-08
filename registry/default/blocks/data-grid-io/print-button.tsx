"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import { useDataGridLabels, type DataGridIOLabels, type DeepPartialLabels, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { emitAddonError, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { Button } from "@/components/ui/button";
import { useDataGridPrint } from "./use-data-grid-print";
import type { PrintGridOptions } from "./print-grid";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Props for {@link DataGridPrintButton}. */
export type DataGridPrintButtonProps = {
  className?: string | undefined;
  /** Overrides the strings of the button. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridIOLabels> | undefined;
  /** Print options applied to the pass; default `{ scope: "view", includeHeaders: true }`. */
  options?: PrintGridOptions | undefined;
  /** Receives a failed print as a `print-failed` event with `retry`, in place of the grid's `onError`. Without both, the failure logs a dev-only warning. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
};

/**
 * Toolbar-slot print trigger: opens the browser print dialog with the grid's rows as a plain
 * paged table (the dialog's "Save as PDF" produces the PDF). `size-8` + ghost variant matches
 * the toolbar's other icon buttons.
 */
export function DataGridPrintButton(props: DataGridPrintButtonProps): ReactNode {
  const { className, options, onError, labels: localLabels } = props;
  const gridLabels = useDataGridLabels();
  const labels = useMemo(() => withLocalLabels(gridLabels, "io", localLabels), [gridLabels, localLabels]);
  const storeApi = useDataGridStoreApi();
  const { printGrid } = useDataGridPrint();
  const [busy, setBusy] = useState(false);
  const runRef = useRef<AbortController | null>(null);
  const printRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      runRef.current?.abort();
      printRef.current = null;
    },
    [],
  );

  // The retry prints with the current options, never during a print, and nothing after unmount.
  const retry = () => {
    if (runRef.current === null) printRef.current?.();
  };

  const print = () => {
    runRef.current?.abort();
    const run = new AbortController();
    runRef.current = run;
    const signal = options?.signal ? AbortSignal.any([options.signal, run.signal]) : run.signal;
    setBusy(true);
    printGrid({ ...options, signal })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        emitAddonError(onError, storeApi, { code: "print-failed", message: labels.io.printFailed, error, retry }, () => {
          if (process.env.NODE_ENV !== "production") console.warn("[data-grid-io] print failed", error);
        });
      })
      .finally(() => {
        if (runRef.current !== run) return;
        runRef.current = null;
        setBusy(false);
      });
  };
  useLayoutEffect(() => {
    printRef.current = print;
  });

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={className}
      aria-label={labels.io.printButtonAriaLabel}
      aria-busy={busy || undefined}
      onClick={print}
    >
      <Printer />
    </Button>
  );
}
