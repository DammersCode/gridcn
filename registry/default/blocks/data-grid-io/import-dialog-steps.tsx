"use client";

import { Fragment, useId, type ReactNode, type RefObject } from "react";
import { CircleDashed, EyeOff, Paperclip, Plus, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DataGridLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { canonicalLocale, columnLabelText } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ImportColumnMapping } from "./build-imported-rows";
import type { ImportErrorKey, ImportFileState } from "./use-data-grid-import";
import type { ImportCheckRefusal, ImportCheckSummary } from "./import-check";
import type { CsvDelimiter } from "./parse-import-file";
import type { ImportReview } from "./import-review";
import { Dropzone, DropzoneEmptyState, type DropzoneAccept, type DropzoneRejection } from "@/registry/default/blocks/dropzone/dropzone";

type SelectItems<TValue extends string> = { value: TValue; label: string }[];

/** Mapping-select value for a source column that maps to no grid column. */
export const SKIP_VALUE = "__skip__";

/** Mapping-select value for a source column that becomes a new grid column. */
export const NEW_COLUMN_VALUE = "__new__";

/** Refusals the check step lists. */
const CHECK_STEP_ROWS = 100;

export type ImportFileZoneProps = {
  hidden: boolean;
  preview: ImportFileState | null;
  accept: DropzoneAccept;
  acceptedTypesLabel: string;
  maxFileBytes: number;
  onDrop: (acceptedFiles: File[], rejections: DropzoneRejection[]) => void;
  labels: DataGridLabels;
};

export function ImportFileZone({ hidden, preview, accept, acceptedTypesLabel, maxFileBytes, onDrop, labels }: ImportFileZoneProps): ReactNode {
  if (hidden) return null;
  return preview ? (
    <Dropzone compact accept={accept} accessibleDescription={acceptedTypesLabel} maxFiles={1} maxSize={maxFileBytes} onDrop={onDrop} aria-label={labels.io.chooseFile}>
      <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{preview.fileName}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{labels.io.replaceFile}</span>
    </Dropzone>
  ) : (
    <Dropzone accept={accept} accessibleDescription={acceptedTypesLabel} maxFiles={1} maxSize={maxFileBytes} onDrop={onDrop} aria-label={labels.io.chooseFile}>
      <DropzoneEmptyState title={labels.io.chooseFile} description={labels.io.emptyDropzoneCaption(labels.io.maxFileSize(maxFileBytes))} />
    </Dropzone>
  );
}

export type ImportAlertsProps = {
  importBlock: "importNeedsOnImport" | "importReadOnly" | null;
  unsupportedDrop: boolean;
  error: ImportErrorKey | null;
  doneMessage: string | null;
  buildError: ImportErrorKey | "importBuildFailed" | "checkFailed" | null;
  mergeFailed: boolean;
  mergeMessage: string | null;
  labels: DataGridLabels;
};

export function ImportAlerts({ importBlock, unsupportedDrop, error, doneMessage, buildError, mergeFailed, mergeMessage, labels }: ImportAlertsProps): ReactNode {
  return (
    <>
      {importBlock && <p role="alert" className="text-sm text-destructive">{labels.io[importBlock]}</p>}

      {unsupportedDrop && <p role="alert" className="text-sm text-destructive">{labels.io.errorUnsupportedFile}</p>}

      {error && <p role="alert" className="text-sm text-destructive">{labels.io[error]}</p>}

      {doneMessage && <p role="alert" className="text-sm text-foreground">{doneMessage}</p>}

      {buildError && <p role="alert" className="text-sm text-destructive">{labels.io[buildError]}</p>}

      {mergeFailed && (
        <p role="alert" className="text-sm text-destructive">
          {mergeMessage ? labels.io.importFailedWithMessage(mergeMessage) : labels.io.importMergeFailed}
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
  labels: DataGridLabels;
};

export function CheckStepTable({ refusals, more, summary, columns, locale, labels }: CheckStepTableProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-medium text-foreground">{labels.io.checkSummary({ refused: refusals.length + more, ...summary })}</p>
      <div className="min-w-0 overflow-hidden rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{labels.io.checkRowHeading}</TableHead>
              <TableHead>{labels.io.checkColumnHeading}</TableHead>
              <TableHead>{labels.io.checkMessageHeading}</TableHead>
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
        <span className="text-xs text-muted-foreground">{labels.io.checkAndMore(refusals.length + more - CHECK_STEP_ROWS)}</span>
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
  labels: DataGridLabels;
};

export function ImportOptionsRow({ preview, headerRowId, delimiterItems, setHasHeaderRow, setDelimiter, setSheetName, labels }: ImportOptionsRowProps): ReactNode {
  return (
    <div data-import-options className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-2">
        <Checkbox id={headerRowId} checked={preview.hasHeaderRow} onCheckedChange={(checked) => setHasHeaderRow(checked === true)} />
        <Label htmlFor={headerRowId}>{labels.io.hasHeaderRow}</Label>
      </div>
      {preview.delimiter !== undefined && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          {labels.io.delimiter}
          <Select items={delimiterItems} value={preview.delimiter} onValueChange={(value) => {
            const item = delimiterItems.find((option) => option.value === value);
            if (item) void setDelimiter(item.value);
          }}>
            <SelectTrigger className="w-fit min-w-36" size="sm" aria-label={labels.io.delimiter}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent role="dialog" aria-label={labels.io.delimiter}>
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
          {labels.io.sheet}
          <Select value={preview.sheetName ?? preview.sheetNames[0]} onValueChange={(value) => {
            if (typeof value === "string") void setSheetName(value);
          }}>
            <SelectTrigger className="w-fit min-w-40 max-w-full" size="sm" aria-label={labels.io.sheet}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent role="dialog" aria-label={labels.io.sheet}>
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
  /** The import columns that map to each grid column; a grid column takes one source. */
  sourcesOf: ReadonlyMap<string, ReadonlySet<number>>;
  mappingId: string;
  mappingItems: SelectItems<string>;
  setMapping: (importColumnIndex: number, gridColumnId: string | null) => void;
  setNewColumn: (importColumnIndex: number) => void;
  /** The cells the import would clear, from the last review build. */
  review: ImportReview | null;
  labels: DataGridLabels;
};

type MappingState = "mapped" | "skipped" | "new" | "undecided";

const mappingStateOf = (entry: ImportColumnMapping | undefined): MappingState =>
  entry?.undecided ? "undecided" : entry?.newColumn ? "new" : (entry?.gridColumnId ?? null) === null ? "skipped" : "mapped";

const STATE_BADGES = {
  skipped: { Icon: EyeOff, variant: "outline", className: "", label: (labels: DataGridLabels) => labels.io.skippedColumnBadge },
  new: { Icon: Plus, variant: "secondary", className: "", label: (labels: DataGridLabels) => labels.io.newColumnBadge },
  undecided: { Icon: CircleDashed, variant: "outline", className: "border-dashed border-foreground/40", label: (labels: DataGridLabels) => labels.io.notMappedBadge },
} as const;

/** The import columns that map to each grid column. */
function sourcesByGridColumn(mapping: readonly ImportColumnMapping[]): Map<string, Set<number>> {
  const sources = new Map<string, Set<number>>();
  for (const { importColumnIndex, gridColumnId } of mapping) {
    if (gridColumnId === null) continue;
    const set = sources.get(gridColumnId) ?? new Set<number>();
    set.add(importColumnIndex);
    sources.set(gridColumnId, set);
  }
  return sources;
}

function MappingHeadCell({ header, importColumnIndex, mapping, sourcesOf, mappingId, mappingItems, setMapping, setNewColumn, review, labels }: MappingHeadCellProps): ReactNode {
  const entry = mapping[importColumnIndex];
  const state = mappingStateOf(entry);
  const value = state === "undecided" ? null : state === "new" ? NEW_COLUMN_VALUE : (entry?.gridColumnId ?? SKIP_VALUE);
  const stateBadge = state === "mapped" ? null : STATE_BADGES[state];
  const invalidCount = entry?.gridColumnId ? (review?.counts.get(entry.gridColumnId) ?? 0) : 0;
  const invalidReasons = entry?.gridColumnId ? review?.reasons.get(entry.gridColumnId) : undefined;
  const selectedLabel = mappingItems.find((item) => item.value === value)?.label;
  const triggerId = `${mappingId}-select-${importColumnIndex}`;
  const badgeId = `${mappingId}-state-${importColumnIndex}`;
  const invalidId = `${mappingId}-invalid-${importColumnIndex}`;
  const labelledBy = [stateBadge && badgeId, invalidCount > 0 && invalidId].filter(Boolean).join(" ");
  // one source per grid column: a column mapped elsewhere is disabled
  const takenElsewhere = (gridColumnId: string) => {
    const sources = sourcesOf.get(gridColumnId);
    return sources !== undefined && (sources.size > 1 || !sources.has(importColumnIndex));
  };
  return (
    <TableHead data-mapping-state={state} className="h-auto bg-muted/50 p-1.5 align-top whitespace-normal">
      <div data-mapping-label id={`${mappingId}-header-${importColumnIndex}`} className={cn("mb-1 truncate", state === "skipped" && "text-muted-foreground")} title={header}>
        {header}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <Select
          items={mappingItems}
          value={value}
          onValueChange={(next) => {
            if (next === NEW_COLUMN_VALUE) setNewColumn(importColumnIndex);
            else setMapping(importColumnIndex, next === SKIP_VALUE || next === null ? null : next);
          }}
        >
          <SelectTrigger
            id={triggerId}
            className={cn("w-full min-w-0", state === "undecided" && "border-dashed border-foreground/40")}
            size="sm"
            title={selectedLabel ?? labels.io.chooseMapping}
            aria-label={labels.io.mapColumnAriaLabel(header)}
            aria-labelledby={labelledBy ? `${triggerId} ${labelledBy}` : undefined}
          >
            <SelectValue className="min-w-0">{() => <span className={cn("min-w-0 truncate", selectedLabel === undefined && "text-muted-foreground italic")}>{selectedLabel ?? labels.io.chooseMapping}</span>}</SelectValue>
          </SelectTrigger>
          <SelectContent role="dialog" aria-label={labels.io.mapColumnAriaLabel(header)}>
            {mappingItems.map((item) => (
              <SelectItem key={item.value} value={item.value} disabled={takenElsewhere(item.value)}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(state === "mapped" || state === "new") && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            id={`${mappingId}-skip-${importColumnIndex}`}
            aria-label={labels.io.skipColumnQuick}
            aria-labelledby={`${mappingId}-skip-${importColumnIndex} ${mappingId}-header-${importColumnIndex}`}
            onClick={() => setMapping(importColumnIndex, null)}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>
      {(stateBadge || invalidCount > 0) && (
        <div className="mt-1 flex min-w-0 flex-wrap gap-1">
          {stateBadge && (
            <Badge id={badgeId} data-mapping-label variant={stateBadge.variant} className={cn("max-w-full", stateBadge.className)}>
              <stateBadge.Icon aria-hidden="true" />
              <span className="truncate" title={stateBadge.label(labels)}>{stateBadge.label(labels)}</span>
            </Badge>
          )}
          {invalidCount > 0 && (
            <Badge id={invalidId} data-mapping-label variant="destructive" className="max-w-full text-foreground" title={invalidReasons && labels.io.invalidReasonsTitle(invalidReasons)}>
              <TriangleAlert aria-hidden="true" className="text-destructive" />
              <span className="truncate">{labels.io.invalidValuesBadge(invalidCount)}</span>
            </Badge>
          )}
        </div>
      )}
    </TableHead>
  );
}

export type ImportMappingPreviewProps = Omit<MappingHeadCellProps, "header" | "importColumnIndex" | "mapping" | "sourcesOf"> & {
  preview: ImportFileState;
  previewRows: string[][];
  importRowCount: number;
  /** One status line per grid column with values the import would clear. */
  reviewLines: readonly string[];
  /** The review shown is for an older mapping while a newer run is open. */
  reviewPending: boolean;
  /** Sets every undecided column to skip; absent outside `mappingMode: "explicit"`. */
  onSkipUndecided?: (() => void) | undefined;
};

export function ImportMappingPreview({ preview, previewRows, importRowCount, mappingId, mappingItems, setMapping, setNewColumn, review, reviewLines, reviewPending, onSkipUndecided, labels }: ImportMappingPreviewProps): ReactNode {
  const sourcesOf = sourcesByGridColumn(preview.mapping);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{labels.io.mapColumns}</span>
        {onSkipUndecided && (
          <Button type="button" variant="outline" size="sm" disabled={!preview.mapping.some((entry) => entry.undecided)} onClick={onSkipUndecided}>
            {labels.io.skipUnmapped}
          </Button>
        )}
      </div>
      {/* the mask sits on the scroller, so the border stays on this wrapper */}
      <div className="min-w-0 overflow-hidden rounded-md border border-border *:data-[slot=table-container]:supports-[animation-timeline:scroll()]:scroll-fade-x">
        {/* fixed layout gives every column an identical track — keeps selects and preview cells aligned */}
        <Table className="table-fixed" aria-label={labels.io.preview} style={{ minWidth: `${preview.importHeaders.length * 9}rem` }}>
          <TableHeader>
            <TableRow className="hover:bg-transparent has-aria-expanded:bg-transparent">
              {preview.importHeaders.map((header, importColumnIndex) => (
                <MappingHeadCell key={importColumnIndex} header={header} importColumnIndex={importColumnIndex} mapping={preview.mapping} sourcesOf={sourcesOf} mappingId={mappingId} mappingItems={mappingItems} setMapping={setMapping} setNewColumn={setNewColumn} review={review} labels={labels} />
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {previewRows.map((row, rowIndex) => (
              <TableRow key={rowIndex} className="hover:bg-transparent">
                {preview.importHeaders.map((_, columnIndex) => {
                  const text = row[columnIndex] ?? "";
                  const reason = review?.cells.get(`${rowIndex}:${columnIndex}`);
                  return (
                    <TableCell
                      key={columnIndex}
                      data-invalid={reason === undefined ? undefined : "true"}
                      className={cn("p-1.5 whitespace-normal text-muted-foreground", mappingStateOf(preview.mapping[columnIndex]) === "skipped" && "line-through", reason !== undefined && "text-destructive underline decoration-wavy")}
                      title={reason ? labels.io.invalidCellTitle(text, reason) : text}
                    >
                      <span className="line-clamp-4 break-words">{text}</span>
                      {reason && <span className="sr-only">{labels.io.invalidCellTitle("", reason)}</span>}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div role="status" aria-busy={reviewPending} className="text-sm text-destructive transition-opacity aria-busy:opacity-60">
        {reviewLines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {preview.importHeaders.length > 1 && (
        <span className="text-xs text-muted-foreground">{labels.io.mapColumnsHint}</span>
      )}
      <span className="text-xs text-muted-foreground">
        {labels.io.previewTruncated(previewRows.length, importRowCount)}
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
  /** The rows are written: only Close remains. */
  done: boolean;
  /** Why Import is disabled, shown next to it. */
  confirmHint: string | null;
  labels: DataGridLabels;
};

export function ImportFooter({ checking, onBack, onImportAnyway, onCancel, onConfirm, confirmButtonRef, confirmDisabled, isValidating, done, confirmHint, labels }: ImportFooterProps): ReactNode {
  const hintId = useId();
  if (done) {
    return (
      <DialogFooter>
        <Button type="button" onClick={onCancel} autoFocus>
          {labels.io.close}
        </Button>
      </DialogFooter>
    );
  }
  return (
    <DialogFooter>
      <p id={hintId} role="status" className="self-center text-sm text-muted-foreground sm:mr-auto">
        {checking ? null : confirmHint}
      </p>
      {checking ? (
        <Fragment key="check">
          <Button type="button" variant="outline" onClick={onBack} autoFocus>
            {labels.io.back}
          </Button>
          <Button type="button" onClick={onImportAnyway} disabled={isValidating}>
            {labels.io.importAnyway}
          </Button>
        </Fragment>
      ) : (
        <Fragment key="confirm">
          <Button type="button" variant="outline" onClick={onCancel}>
            {labels.io.cancel}
          </Button>
          <Button ref={confirmButtonRef} type="button" onClick={onConfirm} disabled={confirmDisabled} aria-describedby={confirmHint ? hintId : undefined}>
            {labels.io.import}
          </Button>
        </Fragment>
      )}
    </DialogFooter>
  );
}
