"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { useDataGridLabels, type DataGridIOLabels, type DeepPartialLabels, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { emitAddonError, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDataGridExport } from "./use-data-grid-export";
import type { ExportGridOptions, ExportResult } from "./export-grid";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A file format that the export button writes. */
export type ExportFormat = "xlsx" | "csv";

/** The `export-failed` event of {@link DataGridExportButton}: a {@link GridErrorEvent} with the format that failed. */
export type ExportErrorEvent = GridErrorEvent & { format: ExportFormat };

/** Props for {@link DataGridExportButton}. */
export type DataGridExportButtonProps<TData = unknown> = {
  className?: string | undefined;
  /** Overrides the strings of the button and its menu. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridIOLabels> | undefined;
  /** The formats the button offers; one format exports on click, several open a menu. Default `["xlsx", "csv"]`. */
  formats?: readonly ExportFormat[] | undefined;
  /** Export options applied to both formats besides `format` itself, including `columns`, `formatCell`, and `output`; default `{ scope: 'view', includeHeaders: true }`. With `source`, the menu adds "all rows" items that export the source's rows; the plain items export the rows the grid holds. */
  options?: Omit<ExportGridOptions<TData>, "format"> | undefined;
  /** Receives a failed export as an `export-failed` event with `format` and `retry`, in place of the grid's `onError`. Without both, the failure logs a dev-only warning. */
  onError?: ((event: ExportErrorEvent) => void) | undefined;
};

/**
 * Toolbar-slot export trigger: a ghost icon button opening a dropdown of xlsx/csv, wired to
 * {@link useDataGridExport}. `size-8` + ghost variant matches the toolbar's other icon buttons.
 */
export function DataGridExportButton<TData = unknown>(props: DataGridExportButtonProps<TData>): ReactNode {
  const { className, formats = ["xlsx", "csv"], options, onError, labels: localLabels } = props;
  const gridLabels = useDataGridLabels();
  const labels = useMemo(() => withLocalLabels(gridLabels, "io", localLabels), [gridLabels, localLabels]);
  const storeApi = useDataGridStoreApi();
  const { exportGrid } = useDataGridExport();
  const { source, ...loadedOptions } = options ?? {};
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const runRef = useRef<((format: ExportFormat, all: boolean) => void) | null>(null);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      runRef.current = null;
    },
    [],
  );

  const cancelExport = useCallback(() => controllerRef.current?.abort(), []);

  const runExport = (format: ExportFormat, all: boolean) => {
    const controller = new AbortController();
    controllerRef.current = controller;
    const tracked = all || loadedOptions.output !== undefined;
    setDone("");
    setRunning(tracked);
    const signal = loadedOptions.signal ? AbortSignal.any([controller.signal, loadedOptions.signal]) : controller.signal;
    exportGrid({ ...loadedOptions, format, signal, ...(all ? { source } : {}) })
      .then((result: ExportResult) => {
        if (tracked && controllerRef.current === controller) setDone(labels.io.exportDone(result.rowCount, result.truncated));
      })
      .catch((error: unknown) => {
        const current = controllerRef.current === controller;
        if (signal.aborted) {
          if (tracked && current) setDone(labels.io.exportCancelled);
          return;
        }
        if (tracked && current) setDone(labels.io.exportFailed);
        // The retry runs the current options, never while an export runs, and nothing after unmount.
        const retry = () => {
          if (controllerRef.current === null) runRef.current?.(format, all);
        };
        const event: ExportErrorEvent = { code: "export-failed", message: labels.io.exportFailed, error, retry, format };
        emitAddonError(onError, storeApi, event, () => {
          if (process.env.NODE_ENV !== "production") console.warn(`[data-grid-io] ${format} export failed`, error);
        });
      })
      .finally(() => {
        if (controllerRef.current !== controller) return;
        controllerRef.current = null;
        setRunning(false);
      });
  };
  useLayoutEffect(() => {
    runRef.current = runExport;
  });

  const singleFormat = formats.length === 1 && !source;
  const trigger = (
    <Button type="button" variant="ghost" size="icon" className={className} aria-label={singleFormat && running ? labels.io.exportCancel : labels.io.exportButtonAriaLabel} aria-busy={running || undefined} onClick={singleFormat ? () => (running ? cancelExport() : runExport(at(formats, 0), false)) : undefined}>
      <Download />
    </Button>
  );

  const status = (
    <span role="status" className="sr-only">
      {done}
    </span>
  );

  if (singleFormat) {
    return (
      <>
        {trigger}
        {status}
      </>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent align="start">
          {formats.includes("xlsx") && (
            <DropdownMenuItem disabled={running} onClick={() => runExport("xlsx", false)}>
              {labels.io.exportXlsx}
            </DropdownMenuItem>
          )}
          {formats.includes("csv") && (
            <DropdownMenuItem disabled={running} onClick={() => runExport("csv", false)}>
              {labels.io.exportCsv}
            </DropdownMenuItem>
          )}
          {source && formats.includes("xlsx") && (
            <DropdownMenuItem disabled={running} onClick={() => runExport("xlsx", true)}>
              {labels.io.exportAllXlsx}
            </DropdownMenuItem>
          )}
          {source && formats.includes("csv") && (
            <DropdownMenuItem disabled={running} onClick={() => runExport("csv", true)}>
              {labels.io.exportAllCsv}
            </DropdownMenuItem>
          )}
          {running && <DropdownMenuItem onClick={cancelExport}>{labels.io.exportCancel}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {status}
    </>
  );
}
