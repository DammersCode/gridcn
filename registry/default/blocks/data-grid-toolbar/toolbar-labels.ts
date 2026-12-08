"use client";

import { createContext, useContext, useMemo } from "react";
import { useDataGridLabels, type DataGridLabels, type DataGridToolbarLabels, type DeepPartialLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";

/** The `labels` override of the enclosing `DataGridToolbar`. */
export const ToolbarLabelsContext = createContext<DeepPartialLabels<DataGridToolbarLabels> | undefined>(undefined);

/** The grid labels with the `labels` override of the enclosing `DataGridToolbar` merged into `toolbar`. */
export function useToolbarLabels(): DataGridLabels {
  const gridLabels = useDataGridLabels();
  const local = useContext(ToolbarLabelsContext);
  return useMemo(() => withLocalLabels(gridLabels, "toolbar", local), [gridLabels, local]);
}
