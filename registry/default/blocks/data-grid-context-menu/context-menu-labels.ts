"use client";

import { createContext, useContext, useMemo } from "react";
import { useDataGridLabels, type DataGridContextMenuLabels, type DataGridLabels, type DeepPartialLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";

/** The `labels` override of the enclosing `DataGridContextMenu`, for its menus and the header dropdowns inside it. */
export const DataGridContextMenuLabelsContext = createContext<DeepPartialLabels<DataGridContextMenuLabels> | undefined>(undefined);

/** The grid labels with the override of the enclosing `DataGridContextMenu` merged into `contextMenu`. */
export function useContextMenuLabels(): DataGridLabels {
  const gridLabels = useDataGridLabels();
  const local = useContext(DataGridContextMenuLabelsContext);
  return useMemo(() => withLocalLabels(gridLabels, "contextMenu", local), [gridLabels, local]);
}
