"use client";

import { useCallback } from "react";
import { useDataGridAnnounce, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { exportGrid, type ExportGridOptions, type ExportResult } from "./export-grid";

/** Public export trigger returned by {@link useDataGridExport}. */
export type UseDataGridExportResult = {
  /** Serializes the grid per `options` and triggers a browser download, or hands the file to `options.output`. */
  exportGrid: <TData = unknown>(options?: ExportGridOptions<TData>) => Promise<ExportResult>;
};

/** Wires {@link exportGrid} to the grid's store instance, for toolbar buttons and custom triggers. */
export function useDataGridExport(): UseDataGridExportResult {
  const storeApi = useDataGridStoreApi();
  const announce = useDataGridAnnounce();

  const run = useCallback(
    <TData = unknown,>(options?: ExportGridOptions<TData>) => {
      const state = storeApi.getState();
      // A checked server tree row with unloaded descendants: the export takes the loaded rows.
      if ((options?.scope === "checked-rows" || options?.scope === "selection") && state.treeChecks?.count === null && !state.selection.current) announce("checkedRowsUnloaded", 0);
      return exportGrid(state, options);
    },
    [storeApi, announce],
  );

  return { exportGrid: run };
}
