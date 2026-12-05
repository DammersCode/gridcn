"use client";

import { Fragment, type ReactNode, type RefObject } from "react";
import { Paperclip, X } from "lucide-react";
import type { DataGridLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { canonicalLocale, columnLabelText } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ImportColumnMapping } from "./build-imported-rows";
import type { ImportErrorKey, ImportFileState } from "./use-data-grid-import";
import type { ImportCheckRefusal, ImportCheckSummary } from "./import-check";
import type { CsvDelimiter } from "./parse-import-file";
import { Dropzone, DropzoneEmptyState, type DropzoneAccept, type DropzoneRejection } from "@/registry/default/blocks/dropzone/dropzone";

type IoLabels = DataGridLabels["io"];
type SelectItems<TValue extends string> = { value: TValue; label: string }[];

/** Mapping-select value for a source column that maps to no grid column. */
export const SKIP_VALUE = "__skip__";

/** Refusals the check step lists. */
const CHECK_STEP_ROWS = 100;

export type ImportFileZoneProps = {
  hidden: boolean;
  preview: ImportFileState | null;
  accept: DropzoneAccept;
  acceptedTypesLabel: string;
  maxFileBytes: number;
  onDrop: (acceptedFiles: File[], rejections: DropzoneRejection[]) => void;
  io: IoLabels;
};

export function ImportFileZone({ hidden, preview, accept, acceptedTypesLabel, maxFileBytes, onDrop, io }: ImportFileZoneProps): ReactNode {
  if (hidden) return null;
  return preview ? (
    <Dropzone compact accept={accept} accessibleDescription={acceptedTypesLabel} maxFiles={1} maxSize={maxFileBytes} onDrop={onDrop} aria-label={io.chooseFile}>
      <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{preview.fileName}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{io.replaceFile}</span>
    </Dropzone>
  ) : (
    <Dropzone accept={accept} accessibleDescription={acceptedTypesLabel} maxFiles={1} maxSize={maxFileBytes} onDrop={onDrop} aria-label={io.chooseFile}>
      <DropzoneEmptyState title={io.chooseFile} description={io.emptyDropzoneCaption(io.maxFileSize(maxFileBytes))} />
    </Dropzone>
  );
}

export type ImportAlertsProps = {
  importBlock: "importNeedsOnImport" | "importReadOnly" | null;
  unsupportedDrop: boolean;
  error: ImportErrorKey | null;
  rejectedCount: number;
  buildError: ImportErrorKey | "importBuildFailed" | "checkFailed" | null;
  mergeFailed: boolean;
  mergeMessage: string | null;
  io: IoLabels;
};

export function ImportAlerts({ importBlock, unsupportedDrop, error, rejectedCount, buildError, mergeFailed, mergeMessage, io }: ImportAlertsProps): ReactNode {
  return (
    <>
      {importBlock && <p role="alert" className="text-sm text-destructive">{io[importBlock]}</p>}

      {unsupportedDrop && <p role="alert" className="text-sm text-destructive">{io.errorUnsupportedFile}</p>}

      {error && <p role="alert" className="text-sm text-destructive">{io[error]}</p>}

      {rejectedCount > 0 && <p role="alert" className="text-sm text-destructive">{io.importRejectedCells(rejectedCount)}</p>}

      {buildError && <p role="alert" className="text-sm text-destructive">{io[buildError]}</p>}

      {mergeFailed && (
        <p role="alert" className="text-sm text-destructive">
          {mergeMessage ? io.importFailedWithMessage(mergeMessage) : io.importMergeFailed}
        </p>
      )}
    </>
  );
}

export type CheckStepTableProps = {
  refusals: readonly ImportCheckRefusal[];
  more: number;
  summary?: ImportCheckSummary | undefined;
  columns: readonly Parameters<typeof columnLabelText>[0][];
  locale: string;
  io: IoLabels;
};

export function CheckStepTable({ refusals, more, summary, columns, locale, io }: CheckStepTableProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-medium text-foreground">{io.checkSummary({ refused: refusals.length + more, ...summary })}</p>
      <div className="min-w-0 overflow-hidden rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{io.checkRowHeading}</TableHead>
              <TableHead>{io.checkColumnHeading}</TableHead>
              <TableHead>{io.checkMessageHeading}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {refusals.slice(0, CHECK_STEP_ROWS).map((refusal, index) => {
              const column = columns.find((candidate) => candidate.id === refusal.columnId);
              return (
                <TableRow key={index} className="hover:bg-transparent">
                  <TableCell className="p-1.5">{(refusal.rowIndex + 1).toLocaleString(canonicalLocale(locale))}</TableCell>
                  <TableCell className="p-1.5">{column ? columnLabelText(column) : ""}</TableCell>
                  <TableCell className="whitespace-normal p-1.5 text-muted-foreground">{refusal.message ?? ""}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {refusals.length + more > CHECK_STEP_ROWS && (
        <span className="text-xs text-muted-foreground">{io.checkAndMore(refusals.length + more - CHECK_STEP_ROWS)}</span>
      )}
    </div>
  );
}

export type ImportOptionsRowProps = {
  preview: ImportFileState;
  headerRowId: string;
  delimiterItems: SelectItems<CsvDelimiter>;
  setHasHeaderRow: (hasHeaderRow: boolean) => void;
  setDelimiter: (delimiter: CsvDelimiter) => Promise<void>;
  setSheetName: (sheetName: string) => Promise<void>;
  io: IoLabels;
};

export function ImportOptionsRow({ preview, headerRowId, delimiterItems, setHasHeaderRow, setDelimiter, setSheetName, io }: ImportOptionsRowProps): ReactNode {
  return (
    <div className="flex items-center gap-4">
      <div className="flex items-center gap-2">
        <Checkbox id={headerRowId} checked={preview.hasHeaderRow} onCheckedChange={(checked) => setHasHeaderRow(checked === true)} />
        <Label htmlFor={headerRowId}>{io.hasHeaderRow}</Label>
      </div>
      {preview.delimiter !== undefined && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          {io.delimiter}
          <Select items={delimiterItems} value={preview.delimiter} onValueChange={(value) => {
            const item = delimiterItems.find((option) => option.value === value);
            if (item) void setDelimiter(item.value);
          }}>
            <SelectTrigger className="w-36" size="sm" aria-label={io.delimiter}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent role="dialog" aria-label={io.delimiter}>
              {delimiterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      )}
      {preview.sheetNames !== undefined && preview.sheetNames.length > 1 && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          {io.sheet}
          <Select value={preview.sheetName ?? preview.sheetNames[0]} onValueChange={(value) => {
            if (typeof value === "string") void setSheetName(value);
          }}>
            <SelectTrigger className="w-40" size="sm" aria-label={io.sheet}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent role="dialog" aria-label={io.sheet}>
              {preview.sheetNames.map((name) => (
                <SelectItem key={name} value={name} title={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      )}
    </div>
  );
}

type MappingHeadCellProps = {
  header: string;
  importColumnIndex: number;
  mapping: readonly ImportColumnMapping[];
  mappingId: string;
  mappingItems: SelectItems<string>;
  setMapping: (importColumnIndex: number, gridColumnId: string | null) => void;
  io: IoLabels;
};

function MappingHeadCell({ header, importColumnIndex, mapping, mappingId, mappingItems, setMapping, io }: MappingHeadCellProps): ReactNode {
  const currentGridColumnId = mapping[importColumnIndex]?.gridColumnId ?? null;
  // one source per grid column: a column mapped elsewhere is disabled
  const takenElsewhere = new Set(
    mapping
      .filter((m) => m.importColumnIndex !== importColumnIndex && m.gridColumnId !== null)
      .map((m) => m.gridColumnId),
  );
  return (
    <TableHead className="h-auto bg-muted/50 p-1.5 align-top whitespace-normal">
      <div id={`${mappingId}-header-${importColumnIndex}`} className="mb-1 truncate" title={header}>
        {header}
      </div>
      <div className="flex items-center gap-1">
        <Select
          items={mappingItems}
          value={currentGridColumnId ?? SKIP_VALUE}
          onValueChange={(value) =>
            setMapping(importColumnIndex, value === SKIP_VALUE || value === null ? null : value)
          }
        >
          <SelectTrigger className="w-full" size="sm" aria-label={io.mapColumnAriaLabel(header)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent role="dialog" aria-label={io.mapColumnAriaLabel(header)}>
            {mappingItems.map((item) => (
              <SelectItem key={item.value} value={item.value} disabled={takenElsewhere.has(item.value)}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {currentGridColumnId !== null && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            id={`${mappingId}-skip-${importColumnIndex}`}
            aria-label={io.skipColumnQuick}
            aria-labelledby={`${mappingId}-skip-${importColumnIndex} ${mappingId}-header-${importColumnIndex}`}
            onClick={() => setMapping(importColumnIndex, null)}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>
    </TableHead>
  );
}

export type ImportMappingPreviewProps = Omit<MappingHeadCellProps, "header" | "importColumnIndex" | "mapping"> & {
  preview: ImportFileState;
  previewRows: string[][];
  importRowCount: number;
};

export function ImportMappingPreview({ preview, previewRows, importRowCount, mappingId, mappingItems, setMapping, io }: ImportMappingPreviewProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-medium text-foreground">{io.mapColumns}</span>
      <div className="min-w-0 overflow-hidden rounded-md border border-border">
        {/* fixed layout gives every column an identical track — keeps selects and preview cells aligned */}
        <Table className="table-fixed" style={{ minWidth: `${preview.importHeaders.length * 9}rem` }}>
          <TableHeader>
            <TableRow className="hover:bg-transparent has-aria-expanded:bg-transparent">
              {preview.importHeaders.map((header, importColumnIndex) => (
                <MappingHeadCell key={importColumnIndex} header={header} importColumnIndex={importColumnIndex} mapping={preview.mapping} mappingId={mappingId} mappingItems={mappingItems} setMapping={setMapping} io={io} />
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {previewRows.map((row, rowIndex) => (
              <TableRow key={rowIndex} className="hover:bg-transparent">
                {preview.importHeaders.map((_, columnIndex) => (
                  <TableCell key={columnIndex} className="truncate p-1.5 text-muted-foreground" title={row[columnIndex] ?? ""}>
                    {row[columnIndex] ?? ""}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {preview.importHeaders.length > 1 && (
        <span className="text-xs text-muted-foreground">{io.mapColumnsHint}</span>
      )}
      <span className="text-xs text-muted-foreground">
        {io.previewTruncated(previewRows.length, importRowCount)}
      </span>
    </div>
  );
}

export type ImportFooterProps = {
  checking: boolean;
  onBack: () => void;
  onImportAnyway: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  confirmButtonRef: RefObject<HTMLButtonElement | null>;
  confirmDisabled: boolean;
  isValidating: boolean;
  rejectedCount: number;
  io: IoLabels;
};

export function ImportFooter({ checking, onBack, onImportAnyway, onCancel, onConfirm, confirmButtonRef, confirmDisabled, isValidating, rejectedCount, io }: ImportFooterProps): ReactNode {
  return (
    <DialogFooter>
      {checking ? (
        <Fragment key="check">
          <Button type="button" variant="outline" onClick={onBack} autoFocus>
            {io.back}
          </Button>
          <Button type="button" onClick={onImportAnyway} disabled={isValidating}>
            {io.importAnyway}
          </Button>
        </Fragment>
      ) : (
        <Fragment key="confirm">
          <Button type="button" variant="outline" onClick={onCancel}>
            {rejectedCount > 0 ? io.close : io.cancel}
          </Button>
          <Button ref={confirmButtonRef} type="button" onClick={onConfirm} disabled={confirmDisabled}>
            {io.import}
          </Button>
        </Fragment>
      )}
    </DialogFooter>
  );
}
