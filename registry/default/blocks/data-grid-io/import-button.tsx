"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { useDataGridLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DataGridImportDialog, useImportBlock, type DataGridImportDialogProps, type ImportDefaults } from "./import-dialog";

export type { ImportDefaults };

/** Props for {@link DataGridImportButton}: the dialog's props except the open state, plus `className`. */
export type DataGridImportButtonProps<TData> = Omit<DataGridImportDialogProps<TData>, "open" | "onOpenChange" | "className"> & {
  className?: string | undefined;
};

/**
 * Toolbar-slot import trigger: a ghost icon button that opens {@link DataGridImportDialog}.
 * `size-8` + ghost variant matches the toolbar's other icon buttons.
 */
export function DataGridImportButton<TData>(props: DataGridImportButtonProps<TData>): ReactNode {
  const { className, ...dialogProps } = props;
  const gridLabels = useDataGridLabels();
  const labels = useMemo(() => withLocalLabels(gridLabels, "io", dialogProps.labels), [gridLabels, dialogProps.labels]);
  const [open, setOpen] = useState(false);
  const importBlock = useImportBlock(dialogProps.onImport, true);

  return (
    <>
      <Button type="button" variant="ghost" size="icon" className={cn(importBlock !== null && "opacity-50", className)} aria-label={labels.io.importButton} title={importBlock ? labels.io[importBlock] : undefined} onClick={() => setOpen(true)}>
        <Upload />
      </Button>
      <DataGridImportDialog open={open} onOpenChange={setOpen} {...dialogProps} />
    </>
  );
}
