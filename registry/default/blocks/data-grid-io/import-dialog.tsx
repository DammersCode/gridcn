"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDataGridActions, useDataGridAllColumns, useDataGridLabels, type DataGridIOLabels, type DeepPartialLabels, type GateContext, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { callIsolated, columnLabelText, emitAddonError, reportCallbackError, warnDevOnce, useDataGridFlaggedCommit, useDataGridMarkGatePending, useDataGridSelector, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { IMPORT_CANCELLED_MESSAGE, type ImportColumnMapping, type ImportRejectedCell, type ProcessCellFromText } from "./build-imported-rows";
import { importErrorKey, useDataGridImportPreview, type ImportTargetColumn, type ImportDefaults, type ParseFile, type ProcessImportRows, type ImportErrorKey, type ImportMappingMode } from "./use-data-grid-import";
import type { CheckImport, ImportCheckRefusal, ImportCheckSummary } from "./import-check";
import { resolveImportLimits, type CsvDelimiter, type ImportCsvEncoding, type ImportLimits } from "./parse-import-file";
import { acceptedTypeNames, type DropzoneAccept, type DropzoneRejection } from "@/registry/default/blocks/dropzone/dropzone";
import { CheckStepTable, ImportAlerts, ImportFileZone, ImportFooter, ImportMappingPreview, ImportOptionsRow, NEW_COLUMN_VALUE, SKIP_VALUE } from "./import-dialog-steps";
import { withNewColumnIds, type ImportNewColumn } from "./import-new-columns";
import { reviewOf, translatesRejectedCells, useImportReview } from "./import-review";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Accepted import file types, shared by the file input and the {@link Dropzone}. */
const IMPORT_ACCEPT: DropzoneAccept = {
  "text/csv": [".csv"],
  "text/tab-separated-values": [".tsv"],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
};

export type { ImportDefaults };

const DELIMITER_OPTIONS: { value: CsvDelimiter; labelKey: "delimiterComma" | "delimiterSemicolon" | "delimiterTab" | "delimiterPipe" }[] = [
  { value: ",", labelKey: "delimiterComma" },
  { value: ";", labelKey: "delimiterSemicolon" },
  { value: "\t", labelKey: "delimiterTab" },
  { value: "|", labelKey: "delimiterPipe" },
];


/** What `onImport` receives beside the rows. */
export type ImportContext = {
  /** Aborts when the user cancels or the dialog closes. Pass it to your request. */
  signal: AbortSignal;
  /** Cells whose value failed `column.validate`; each was cleared and its row is in `rows`. */
  rejected: readonly ImportRejectedCell[];
  /** Cells of `validationMode: "warn"` columns whose value failed `validate`; each keeps its value in `rows`. The default append flags them in `cellErrors`. */
  flagged: readonly ImportRejectedCell[];
  fileName: string;
  /** The sheet the rows came from; undefined for CSV. */
  sheetName?: string | undefined;
  /** Which file column went to which grid column. */
  mapping: readonly ImportColumnMapping[];
};

/** The file facts `onImport` gets, taken when the user confirms. */
type ImportSource = Pick<ImportContext, "fileName" | "sheetName" | "mapping">;

/** Maximum characters of an `onImport` error message the dialog shows. */
const MAX_ERROR_MESSAGE_LENGTH = 200;

const unloadedByData = new WeakMap<readonly unknown[], boolean>();

// cached on the data identity: the selector runs on every store write
const hasUnloadedRows = (data: readonly unknown[]): boolean => {
  let unloaded = unloadedByData.get(data);
  if (unloaded === undefined) {
    unloaded = false;
    for (let i = 0; i < data.length && !unloaded; i++) unloaded = data[i] === undefined;
    unloadedByData.set(data, unloaded);
  }
  return unloaded;
};

type AppendBlock = "importNeedsOnImport" | "importReadOnly";

const appendBlockOf = (state: { readOnly: boolean; totalRowCount?: number | null | undefined }): AppendBlock | null =>
  state.readOnly ? "importReadOnly" : state.totalRowCount !== undefined ? "importNeedsOnImport" : null;

// the dialog shows a setup block; every other append failure goes to onError
class AppendBlockedError extends Error {}

/** The label key that explains why import is unavailable: a read-only grid takes no import, and the default append needs a client grid, so a grid without `onImport` that holds a server result gets one. */
export function useImportBlock(onImport: unknown, open = true): AppendBlock | null {
  const block = useDataGridSelector<unknown, AppendBlock | null>(appendBlockOf);
  const sparse = useDataGridSelector<unknown, boolean>((s) => open && !onImport && appendBlockOf(s) === null && hasUnloadedRows(s.data));
  return onImport && block !== "importReadOnly" ? null : (block ?? (sparse ? "importNeedsOnImport" : null));
}

/** Props for {@link DataGridImportDialog}. */
export type DataGridImportDialogProps<TData> = {
  /** Merges into the dialog content, which is `max-h-[80vh]` and `sm:max-w-2xl` by default. */
  className?: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Overrides the strings of the dialog. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridIOLabels> | undefined;
  /** Builds a fresh row for import row `index`; required. */
  createRow: (index: number, ctx: GateContext) => TData | Promise<TData>;
  /** Called with the fully-built rows on confirm; the consumer decides how to merge (replace, upsert, or a server call). Default: appends the rows to `data` as one undoable `"import"` change. A grid with `totalRowCount` holds a window of its result, so it has no default and needs this prop. Cells rejected by `validate` are already cleared in these rows. Can be async (e.g. a server upsert) — the dialog stays pending until it settles and surfaces a rejection instead of closing. `ctx.signal` aborts when the user cancels or the dialog closes; pass it to your request. */
  onImport?: ((rows: TData[], ctx: ImportContext) => void | Promise<void>) | undefined;
  /** Receives an `onImport` rejection, a throw in the default append, or a failed `checkImport` as an `import-failed` event, in place of the grid's `onError`. A refused default append shows only in the dialog. The dialog stays open. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /** @deprecated Use `onError`, which receives an `import-failed` event. Called with the error of an `onImport` rejection or a refused default append; ignored when `onError` is set. */
  onImportError?: ((error: unknown) => void) | undefined;
  /** Consumer-configurable preselection defaults (delimiter, header row, skip columns, mapping). Omit to keep the built-in detection. */
  importDefaults?: ImportDefaults | undefined;
  /** Size, row, column, cell, and unpacked-size bounds for the file; omitted fields use `DEFAULT_IMPORT_LIMITS`. `maxFileBytes` also sets the drop zone's `maxSize`. */
  importLimits?: ImportLimits | undefined;
  /** Reads the file instead of the built-in parser. Its rows are checked against `importLimits` afterwards. */
  parseFile?: ParseFile | undefined;
  /** File types the drop zone accepts; default csv, tsv, xls, and xlsx. Pair it with `parseFile` for other types. */
  accept?: DropzoneAccept | undefined;
  /** Decodes a CSV file with this `TextDecoder` label instead of UTF-8. A label outside `IMPORT_CSV_ENCODINGS` shows `labels.io.errorParseFailed`. */
  csvEncoding?: ImportCsvEncoding | undefined;
  /** Rewrites or drops the data rows before they are mapped. `false` cancels the import quietly. The result is checked against `importLimits`. */
  processImportRows?: ProcessImportRows | undefined;
  /** Parses one cell instead of the column's `fromText`. Default: the grid's `processCellFromClipboard`, then `fromText`. The value still passes `column.validate`. Without `processImportRows`, it also runs on file load and on each mapping change, on rows that start as `{}`, to review the values. */
  processCellFromText?: ProcessCellFromText<TData> | undefined;
  /** A file to load when the dialog opens, as if the user had chosen it. */
  file?: File | undefined;
  /** Checks the built rows on your server before `onImport` runs. An answer without `rejected` entries goes on to `onImport`; an answer with entries opens a check step that lists them, with the buttons "Import anyway" and "Back". A throw, a rejection, or an answer in another shape shows `labels.io.checkFailed`; a throw or a rejection also goes to the grid's `onError` as `import-failed`. The answer is read with bounds: 1,000 entries, a row index inside the rows, messages cut at 200 characters. `ctx.signal` aborts when the user cancels, the dialog closes, or a new file loads. Absent: no check. */
  checkImport?: CheckImport<TData> | undefined;
  /** Adds the file columns marked "Add as new column" before the rows land. Absent: the menus lack that option. */
  onAddColumns?: ((columns: ImportNewColumn[], ctx: GateContext) => void | Promise<void>) | undefined;
  /** `"explicit"` maps no column on load: each menu waits for a choice, and Import stays disabled until every column has one. Default `"auto"`. */
  mappingMode?: ImportMappingMode | undefined;
};

type ClipboardParse<TData> = (text: string, ctx: { row: TData; column: unknown; fromText: (text: string) => unknown; signal: AbortSignal }) => unknown;

/** The cell parser of a build: `processCellFromText`, else the grid's `processCellFromClipboard`. */
function cellParserOf<TData>(state: { processCellFromClipboard?: unknown }, processCellFromText: ProcessCellFromText<TData> | undefined): ProcessCellFromText<TData> | undefined {
  // the store erases TData; the clipboard hook reads this grid's rows
  const clipboardParse = state.processCellFromClipboard as ClipboardParse<TData> | undefined;
  return processCellFromText ?? (clipboardParse ? (text, ctx) => clipboardParse(text, { row: ctx.row, column: ctx.column, fromText: ctx.fromText, signal: ctx.signal }) : undefined);
}

/** The rows held back while the user reads the check step. */
type CheckStep<TData> = {
  rows: TData[];
  rejected: readonly ImportRejectedCell[];
  flagged: readonly ImportRejectedCell[];
  source: ImportSource;
  newColumns: readonly ImportNewColumn[];
  refusals: ImportCheckRefusal[];
  more: number;
  summary?: ImportCheckSummary | undefined;
};

/**
 * File-picker -> preview -> column-mapping -> confirm dialog. Parses via
 * {@link useDataGridImportPreview}, builds `TData` rows via {@link buildImportedRows} through each mapped
 * column's cell-type `fromText` + `validate`, then hands the rows to `onImport`. Without `onImport` it
 * appends them through `commitChange`; a replace or a server call passes `onImport`. A cell that
 * fails `validate` is cleared (via its cell type's `clearValue()`), not dropped as a row; the
 * rejected cells are listed in {@link buildImportedRows}'s `rejected` result.
 */
export function DataGridImportDialog<TData>(props: DataGridImportDialogProps<TData>): ReactNode {
  const { open, onOpenChange, createRow, onImport, onError, importDefaults, importLimits, parseFile, accept = IMPORT_ACCEPT, csvEncoding, processImportRows, processCellFromText, file, className, checkImport, onAddColumns, mappingMode, labels: localLabels } = props;
  const onImportError = onError ? undefined : props.onImportError;
  const hasLegacyOnImportError = props.onImportError !== undefined;
  useEffect(() => {
    if (hasLegacyOnImportError) warnDevOnce("`onImportError` is deprecated; pass `onError`, which receives an `import-failed` event", "[data-grid-io]");
  }, [hasLegacyOnImportError]);
  const maxFileBytes = resolveImportLimits(importLimits).maxFileBytes;
  const gridLabels = useDataGridLabels();
  const labels = useMemo(() => withLocalLabels(gridLabels, "io", localLabels), [gridLabels, localLabels]);
  const translatedRejectedCells = translatesRejectedCells(labels.io.importRejectedCells);
  useEffect(() => {
    if (translatedRejectedCells) warnDevOnce("`labels.io.importRejectedCells` is deprecated and not shown; translate `importedRows` and `valuesLeftEmpty`", "[data-grid-io]");
  }, [translatedRejectedCells]);
  const locale = useDataGridSelector((s) => s.locale);
  const actions = useDataGridActions();
  const storeApi = useDataGridStoreApi();
  const commitWithFlags = useDataGridFlaggedCommit();
  const allColumns = useDataGridAllColumns<TData>();
  const [isValidating, setIsValidating] = useState(false);
  /** Generation guard for a held async import: a newer confirm, or closing the dialog, drops the older batch. */
  const confirmTokenRef = useRef(0);
  /** Aborts the in-flight chunked build (large sync imports and async-schema imports alike) when Cancel is clicked or the dialog closes. */
  const abortControllerRef = useRef<AbortController | null>(null);
  const headerRowId = useId();
  const mappingId = useId();
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef(false);
  const [checkStep, setCheckStep] = useState<CheckStep<TData> | null>(null);
  const { preview, error, isParsing, loadFile, setHasHeaderRow, setDelimiter, setSheetName, setMapping, setNewColumn, newColumns, skipUndecided, reset, previewRows, importRows, build } =
    useDataGridImportPreview({ labels: localLabels, defaults: importDefaults, limits: importLimits, parseFile, csvEncoding, onError, mappingMode });
  useDataGridMarkGatePending("import", isParsing || isValidating);
  // Base UI's SelectValue shows the raw value until the popup mounts its items, unless the root gets `items`
  const delimiterItems = DELIMITER_OPTIONS.map((option) => ({ value: option.value, label: labels.io[option.labelKey] }));
  const mappingItems = [{ value: SKIP_VALUE, label: labels.io.skipColumn }, ...(onAddColumns ? [{ value: NEW_COLUMN_VALUE, label: labels.io.addAsNewColumn }] : []), ...allColumns.map((column) => ({ value: column.id, label: columnLabelText(column) }))];
  const undecidedCount = preview?.mapping.filter((entry) => entry.undecided).length ?? 0;
  /** The result once the rows are written with cleared cells; it keeps the dialog open with only Close. */
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const imported = doneMessage !== null;
  // a parent render with an inline parser or onImport keeps the running review
  const processCellRef = useRef(processCellFromText);
  useEffect(() => {
    processCellRef.current = processCellFromText;
  });
  const hasCellParser = processCellFromText !== undefined;
  const hasOnImport = onImport !== undefined;
  const reviewOptions = useMemo(() => {
    if (!open || !preview || checkStep || processImportRows || imported) return null;
    const state = storeApi.getState();
    const latestParser: ProcessCellFromText<TData> | undefined = hasCellParser ? (text, ctx) => (processCellRef.current ? processCellRef.current(text, ctx) : ctx.fromText(text)) : undefined;
    // the same parse and checks as the import; existingRows feed unique() as the default append does
    return { columns: allColumns, cellTypes: state.cellTypes, processCellFromText: cellParserOf<TData>(state, latestParser), existingRows: hasOnImport ? undefined : state.data };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- build changes with the preview and its mapping, which is when the review runs again
  }, [open, preview, build, checkStep, processImportRows, imported, storeApi, allColumns, hasCellParser, hasOnImport]);
  const columnLabel = useCallback(
    (id: string) => {
      const column = allColumns.find((candidate) => candidate.id === id);
      return column ? columnLabelText(column) : (newColumns.find((candidate) => candidate.id === id)?.header ?? id);
    },
    [allColumns, newColumns],
  );
  const unreadableMessage = gridLabels.grid.editorTextRejected;
  const reasonOf = useCallback(
    (cell: ImportRejectedCell) => {
      const options = allColumns.find((candidate) => candidate.id === cell.gridColumnId)?.options;
      // a choice column reads any text but its choices as unreadable, so name the real reason
      const choiceColumn = typeof options === "object" && options !== null && "choices" in options;
      return cell.message === unreadableMessage && choiceColumn ? labels.io.notAnOption(columnLabel(cell.gridColumnId)) : (cell.message ?? "");
    },
    [allColumns, unreadableMessage, labels, columnLabel],
  );
  // an import in flight writes rows and can add columns: the review waits, so unique() never meets the new rows
  const { review, pending: reviewPending } = useImportReview<TData>(build, { options: reviewOptions, reasonOf, rows: importRows, paused: isValidating });
  const reviewLines = review ? [...review.counts].map(([id, count]) => labels.io.invalidValuesSummary(columnLabel(id), count, review.reasons.get(id) ?? [])) : [];
  const doneMessageOf = useCallback(
    (rowCount: number, rejected: readonly ImportRejectedCell[]) =>
      [labels.io.importedRows(rowCount), ...[...reviewOf(rejected).counts].map(([id, count]) => labels.io.valuesLeftEmpty(columnLabel(id), count))].join(" "),
    [labels, columnLabel],
  );

  useEffect(() => {
    if (open) return;
    confirmTokenRef.current += 1;
    abortControllerRef.current?.abort();
    setIsValidating(false);
    setUnsupportedDrop(false);
    setDoneMessage(null);
    setMergeFailed(false);
    setMergeMessage(null);
    setBuildError(null);
    setCheckStep(null);
    reset();
  }, [open, reset]);

  useEffect(() => {
    if (checkStep || !returnFocusRef.current) return;
    returnFocusRef.current = false;
    confirmButtonRef.current?.focus();
  }, [checkStep]);

  useEffect(
    () => () => {
      confirmTokenRef.current += 1;
      abortControllerRef.current?.abort();
    },
    [],
  );

  const [unsupportedDrop, setUnsupportedDrop] = useState(false);
  const onFile = useCallback(
    (file: File) => {
      confirmTokenRef.current += 1;
      abortControllerRef.current?.abort();
      setIsValidating(false);
      setCheckStep(null);
      setUnsupportedDrop(false);
      const targets: ImportTargetColumn[] = allColumns.map((c) => ({ id: c.id, headerText: c.headerText, header: c.header }));
      setDoneMessage(null);
      setMergeFailed(false);
      setMergeMessage(null);
      setBuildError(null);
      void loadFile(file, targets);
    },
    [allColumns, loadFile],
  );

  const loadedPropFileRef = useRef<File | null>(null);
  useEffect(() => {
    if (!open || !file || loadedPropFileRef.current === file) return;
    let cancelled = false;
    // a microtask lets a StrictMode remount cancel this run before the load starts
    queueMicrotask(() => {
      if (cancelled) return;
      loadedPropFileRef.current = file;
      onFile(file);
    });
    return () => {
      cancelled = true;
    };
  }, [open, file, onFile]);
  useEffect(() => {
    if (!open) loadedPropFileRef.current = null;
  }, [open]);

  const onDropFiles = useCallback(
    (acceptedFiles: File[], rejections: DropzoneRejection[]) => {
      // a maxSize rejection is re-routed through loadFile so the parse's own size check surfaces the dialog's too-large error
      const file = acceptedFiles[0] ?? (rejections.some((r) => r.reasons.includes("maxSize")) ? rejections[0]?.file : undefined);
      if (file) onFile(file);
      else if (rejections.some((r) => r.reasons.includes("accept"))) setUnsupportedDrop(true);
    },
    [onFile],
  );

  /** True when `onImport` rejected; the dialog stays open and the import can be retried. */
  const [mergeFailed, setMergeFailed] = useState(false);
  /** Message of the last `onImport` rejection, when it had one. */
  const [mergeMessage, setMergeMessage] = useState<string | null>(null);
  /** Error key of a row hook or build that failed before `onImport`. */
  const [buildError, setBuildError] = useState<ImportErrorKey | "importBuildFailed" | "checkFailed" | null>(null);
  const warnedMissingOnImportRef = useRef(false);
  const appendRows = useCallback(
    (rows: TData[], flagged: readonly ImportRejectedCell[]) => {
      const state = storeApi.getState();
      const block = appendBlockOf(state) ?? (hasUnloadedRows(state.data) ? "importNeedsOnImport" : null);
      if (block) {
        if (block === "importNeedsOnImport" && process.env.NODE_ENV !== "production" && !warnedMissingOnImportRef.current) {
          warnedMissingOnImportRef.current = true;
          console.warn("[data-grid-io] this grid holds a window of its result; pass onImport to send the rows to your server");
        }
        throw new AppendBlockedError(labels.io[block]);
      }
      const start = state.data.length;
      const flags = flagged.flatMap(({ rowIndex, gridColumnId, message }) => {
        const row = rows[rowIndex];
        return row === undefined ? [] : [{ rowId: state.getRowId(row, start + rowIndex), columnId: gridColumnId, message: message ?? "" }];
      });
      commitWithFlags(
        {
          source: "import",
          ops: rows.map((row, offset) => ({ type: "insert" as const, rowId: state.getRowId(row, start + offset), row, index: start + offset })),
        },
        flags,
      );
    },
    [commitWithFlags, storeApi, labels],
  );
  // the grid reads its columns prop in an effect, so a check waits for the commit after the app's update
  const [commitTick, setCommitTick] = useState(0);
  const commitWaitersRef = useRef<(() => void)[]>([]);
  useEffect(() => {
    const waiters = commitWaitersRef.current.splice(0);
    // a microtask: the provider's column sync runs after this child effect, in the same flush
    if (waiters.length > 0) queueMicrotask(() => waiters.forEach((resolve) => resolve()));
  }, [commitTick]);
  const afterCommit = useCallback(
    () =>
      new Promise<void>((resolve) => {
        commitWaitersRef.current.push(resolve);
        setCommitTick((tick) => tick + 1);
      }),
    [],
  );
  /** Asks the app for the columns the grid lacks, and throws, naming them, when one is still missing after the app's update renders. */
  const addNewColumns = useCallback(
    async (columns: readonly ImportNewColumn[], signal: AbortSignal): Promise<void> => {
      const presentIds = () => new Set(storeApi.getState().columns.map((column) => column.id));
      const before = presentIds();
      const toAdd = columns.filter((column) => !before.has(column.id));
      if (toAdd.length === 0) return;
      if (onAddColumns) await onAddColumns(toAdd, { signal });
      await afterCommit();
      const present = presentIds();
      const missing = toAdd.filter((column) => !present.has(column.id));
      if (missing.length > 0 && !signal.aborted) throw new AppendBlockedError(labels.io.columnsNotAdded(missing.map((column) => column.header)));
    },
    [onAddColumns, storeApi, afterCommit, labels],
  );

  const finish = useCallback(
    (built: Pick<CheckStep<TData>, "rows" | "rejected" | "flagged" | "source" | "newColumns">) => {
      setMergeFailed(false);
      setMergeMessage(null);
      setIsValidating(true);
      const token = ++confirmTokenRef.current;
      const signal = abortControllerRef.current?.signal ?? new AbortController().signal;
      const { rejected } = built;
      const { rows, flagged, source } = built;
      void addNewColumns(built.newColumns, signal)
        .then(() => {
          if (confirmTokenRef.current !== token) return;
          if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
          return onImport ? onImport(rows, { signal, rejected, flagged, ...source }) : appendRows(rows, flagged);
        })
        .then(() => {
          if (confirmTokenRef.current === token) actions.clearSelection();
        })
        .then(
          () => {
            if (confirmTokenRef.current !== token) return;
            setIsValidating(false);
            setCheckStep(null);
            if (rejected.length > 0) {
              setDoneMessage(doneMessageOf(built.rows.length, rejected));
              return;
            }
            onOpenChange(false);
          },
          (error: unknown) => {
            if (confirmTokenRef.current !== token) return;
            setIsValidating(false);
            if (error instanceof Error && error.message === IMPORT_CANCELLED_MESSAGE) return;
            setMergeFailed(true);
            setMergeMessage(error instanceof Error && error.message !== "" ? error.message.slice(0, MAX_ERROR_MESSAGE_LENGTH) : null);
            if (onImportError) callIsolated("onImportError threw:", () => onImportError(error));
            else if (!(error instanceof AppendBlockedError)) {
              emitAddonError(onError, storeApi, { code: "import-failed", message: labels.io.importMergeFailed, error }, () => {
                if (onImport && process.env.NODE_ENV !== "production") console.warn("[data-grid-io] onImport rejected; the dialog stays open", error);
              });
            }
          },
        );
    },
    [onImport, onImportError, onError, addNewColumns, appendRows, actions, onOpenChange, storeApi, labels, doneMessageOf],
  );

  const onConfirm = useCallback(() => {
    if (!preview) return;
    const state = storeApi.getState();
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    setBuildError(null);
    const source: ImportSource = { fileName: preview.fileName, sheetName: preview.sheetName, mapping: withNewColumnIds(preview.mapping, newColumns) };
    const token = ++confirmTokenRef.current;
    const fail = (reason: unknown) => {
      if (confirmTokenRef.current !== token) return;
      setIsValidating(false);
      if (reason instanceof Error && reason.message === IMPORT_CANCELLED_MESSAGE) return;
      const key = importErrorKey(reason);
      if (key === "errorTooManyCells" || key === "errorNoRows") return setBuildError(key);
      if (key === null && abortController.signal.aborted) return;
      setBuildError("importBuildFailed");
      reportCallbackError("the import build failed, so the dialog shows importBuildFailed:", reason);
    };
    const built = build<TData>({
      columns: allColumns,
      cellTypes: state.cellTypes,
      createRow,
      signal: abortController.signal,
      processImportRows,
      processCellFromText: cellParserOf<TData>(state, processCellFromText),
      checkImport,
      existingRows: onImport ? undefined : state.data,
      // the store erases TData; validateRow reads this grid's rows
      validateRow: onImport ? state.validateRow : undefined,
      getRowId: (row, index) => state.getRowId(row, state.data.length + index),
    });
    // The dialog stays open with Import disabled while the build runs (chunked so it can repaint and Cancel can land),
    // and closes when the last verdict is in, or drops the batch silently if Cancel/close beat it.
    setIsValidating(true);
    void built.then((result) => {
      if (confirmTokenRef.current !== token) return; // superseded by a newer confirm, or the dialog reset
      setIsValidating(false);
      if (result === null) return;
      const { check } = result;
      if (check?.status === "failed") return setBuildError("checkFailed");
      const ready = { rows: result.rows, rejected: result.rejected, flagged: result.flagged, source, newColumns };
      if (check && check.refusals.length > 0) return setCheckStep({ ...ready, refusals: check.refusals, more: check.more, summary: check.summary });
      finish(ready);
    }, fail);
  }, [preview, build, allColumns, storeApi, createRow, finish, processImportRows, processCellFromText, onImport, checkImport, newColumns]);

  const backFromCheck = useCallback(() => {
    returnFocusRef.current = true;
    setCheckStep(null);
  }, []);

  const onCancel = useCallback(() => {
    abortControllerRef.current?.abort();
    onOpenChange(false);
  }, [onOpenChange]);

  const importBlock = useImportBlock(onImport, open);
  const acceptedTypesLabel = labels.io.dropzoneDescription(acceptedTypeNames(accept), labels.io.maxFileSize(maxFileBytes));

  const importAnyway = () => {
    if (checkStep) finish(checkStep);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className={cn("max-h-[80vh] min-w-0 overflow-y-auto sm:max-w-2xl", className)}>
        <DialogHeader>
          <DialogTitle>{checkStep ? labels.io.checkStepTitle : labels.io.importDialogTitle}</DialogTitle>
          <DialogDescription>{labels.io.importDialogDescription}</DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-3">
          <ImportFileZone hidden={checkStep !== null} preview={preview} accept={accept} acceptedTypesLabel={acceptedTypesLabel} maxFileBytes={maxFileBytes} onDrop={onDropFiles} labels={labels} />
          <ImportAlerts importBlock={importBlock} unsupportedDrop={unsupportedDrop} error={error} doneMessage={doneMessage} buildError={buildError} mergeFailed={mergeFailed} mergeMessage={mergeMessage} labels={labels} />
          {checkStep && <CheckStepTable refusals={checkStep.refusals} more={checkStep.more} summary={checkStep.summary} columns={allColumns} locale={locale} labels={labels} />}
          {preview && !checkStep && (
            <>
              <ImportOptionsRow preview={preview} headerRowId={headerRowId} delimiterItems={delimiterItems} setHasHeaderRow={setHasHeaderRow} setDelimiter={setDelimiter} setSheetName={setSheetName} labels={labels} />
              <ImportMappingPreview preview={preview} previewRows={previewRows} importRowCount={importRows.length} mappingId={mappingId} mappingItems={mappingItems} setMapping={setMapping} setNewColumn={setNewColumn} review={review} reviewLines={reviewLines} reviewPending={reviewPending} onSkipUndecided={mappingMode === "explicit" ? skipUndecided : undefined} labels={labels} />
            </>
          )}
        </div>

        <ImportFooter
          checking={checkStep !== null}
          onBack={backFromCheck}
          onImportAnyway={importAnyway}
          onCancel={onCancel}
          onConfirm={onConfirm}
          confirmButtonRef={confirmButtonRef}
          confirmDisabled={!preview || importBlock !== null || importRows.length === 0 || isParsing || isValidating || undecidedCount > 0}
          isValidating={isValidating}
          done={doneMessage !== null}
          confirmHint={undecidedCount > 0 ? labels.io.columnsNotMapped(undecidedCount) : null}
          labels={labels}
        />
        <DialogClose render={<Button variant="ghost" size="icon-sm" className="absolute top-2 end-2" aria-label={labels.io.close} />}>
          <X />
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
