"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FILE_TOO_LARGE_MESSAGE,
  IMPORT_TOO_MANY_CELLS_MESSAGE,
  PART_TOO_LARGE_MESSAGE,
  UNSUPPORTED_EXCEL_FORMAT_MESSAGE,
  assertImportRows,
  parseImportFile,
  resolveImportLimits,
  type CsvDelimiter,
  type ImportCsvEncoding,
  type ImportLimits,
  type ImportValueMode,
  type ParsedImportFile,
  type ResolvedImportLimits,
} from "./parse-import-file";
import { applyImportOptions, resolveImportMapping, type ImportTargetColumn, type ImportDefaults } from "./match-import-column";
import { runImportCheck, type CheckImport, type ImportCheck } from "./import-check";
import { buildImportedRows, IMPORT_CANCELLED_MESSAGE, type BuildImportedRowsOptions, type BuildImportedRowsResult, type ImportColumnMapping } from "./build-imported-rows";
import { importNewColumns, withNewColumnIds, type ImportNewColumn } from "./import-new-columns";
import { DEFAULT_LABELS, type AnyCellType, type DataGridIOLabels, type DeepPartialLabels, type GateContext, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { emitAddonError, isThenable, reportCallbackError, useOptionalDataGridColumnSource, useOptionalDataGridGateTracker, useOptionalDataGridLabels, useOptionalDataGridStoreApi, withLocalLabels, withPayloadSignal, type GateTracker } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export type { ImportTargetColumn, ImportDefaults };

/** Rows shown in the preview table, capped for readability. */
export const IMPORT_PREVIEW_ROW_COUNT = 10;

/** Keys into `labels.io` for the parse-failure messages {@link useDataGridImportPreview} can surface. */
export type ImportErrorKey = "errorParseFailed" | "errorNoRows" | "errorUnsupportedFile" | "errorUnsupportedExcelFormat" | "errorFileTooLarge" | "errorPartTooLarge" | "errorTooManyCells";

/** Error thrown by {@link parseImportFile} for extensions outside csv/xlsx/xls. */
const UNSUPPORTED_FILE_TYPE_MESSAGE = "unsupported-file-type";

/** True when a parse was aborted (new file chosen, dialog closed) — the caller drops the result instead of surfacing an error. */
function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

/** Maps a parse failure to its dialog error key; null for aborts the caller drops silently. */
export function importErrorKey(err: unknown): ImportErrorKey | null {
  if (isAbortError(err)) return null;
  if (err instanceof Error) {
    switch (err.message) {
      case UNSUPPORTED_FILE_TYPE_MESSAGE:
        return "errorUnsupportedFile";
      case UNSUPPORTED_EXCEL_FORMAT_MESSAGE:
        return "errorUnsupportedExcelFormat";
      case FILE_TOO_LARGE_MESSAGE:
        return "errorFileTooLarge";
      case PART_TOO_LARGE_MESSAGE:
        return "errorPartTooLarge";
      case IMPORT_TOO_MANY_CELLS_MESSAGE:
        return "errorTooManyCells";
    }
  }
  return "errorParseFailed";
}

/** Parsed-and-ready import state, once a file has been chosen and parsed successfully. */
export type ImportFileState = {
  fileName: string;
  /** All parsed rows, including the header row (if `hasHeaderRow`) at index 0. */
  rows: string[][];
  hasHeaderRow: boolean;
  /** Display header per column: the file's header row text, or `labels.io.columnFallback(N)` when there's no header row. */
  importHeaders: string[];
  mapping: ImportColumnMapping[];
  delimiter?: CsvDelimiter | undefined;
  /** Every sheet name in the workbook. Undefined for CSV. Lets a consumer offer a sheet picker when a workbook has more than one sheet. */
  sheetNames?: string[] | undefined;
  /** The sheet `rows` came from (first by default, or the one selected via {@link UseDataGridImportPreviewResult.setSheetName}). Undefined for CSV. */
  sheetName?: string | undefined;
};

/** Return value of {@link useDataGridImportPreview}. */
export type UseDataGridImportPreviewResult = {
  preview: ImportFileState | null;
  error: ImportErrorKey | null;
  /** True while a file is being read/parsed. */
  isParsing: boolean;
  /** Parses `file`; on success populates `preview` with column mapping prefilled by header-text match. */
  loadFile: (file: File, gridColumns: readonly ImportTargetColumn[]) => Promise<void>;
  setHasHeaderRow: (hasHeaderRow: boolean) => void;
  /** Re-parses the current CSV file with the given delimiter override; no-op for xlsx/xls files or before a file is loaded. A failed re-parse sets `error` instead of throwing. */
  setDelimiter: (delimiter: CsvDelimiter) => Promise<void>;
  /**
   * Re-parses the current xlsx/xls workbook with the given sheet; no-op for CSV or before a file
   * is loaded. Switching sheets recomputes the column mapping from scratch (different headers), so
   * any manual mapping the user set on the previous sheet is discarded.
   */
  setSheetName: (sheetName: string) => Promise<void>;
  setMapping: (importColumnIndex: number, gridColumnId: string | null) => void;
  /** Imports a file column as a new grid column. `newColumns` lists it, and `build()` writes its values under the new id. */
  setNewColumn: (importColumnIndex: number) => void;
  /** The file columns set to a new column. Each id is free among the grid's column ids and row fields. Add the columns before the rows land. */
  newColumns: ImportNewColumn[];
  /** Sets every undecided column to skip, and keeps the others. */
  skipUndecided: () => void;
  reset: () => void;
  /** Data rows only (header row excluded when `hasHeaderRow`), capped to `IMPORT_PREVIEW_ROW_COUNT` for the preview table. */
  previewRows: string[][];
  /** All data rows (header row excluded when `hasHeaderRow`) — the full set `onImport` will build from. */
  importRows: string[][];
  /**
   * Builds the `TData` rows from the current preview: `processImportRows` (when given), then
   * `buildImportedRows` with the current mapping. Returns `null` when `processImportRows` returned
   * `false` or there is no preview yet. A hook result outside the import limits rejects with the
   * too-many-cells error. Always returns a Promise.
   */
  build: <TData>(options: BuildImportOptions<TData>) => Promise<ImportBuildResult<TData> | null>;
};

/** Result of {@link UseDataGridImportPreviewResult.build}: with `checkImport`, `check` holds the read answer. */
export type ImportBuildResult<TData> = BuildImportedRowsResult<TData> & { check?: ImportCheck | undefined };

/** Builds one display header per column of the widest row: the file's header cell when present, else `labels.io.columnFallback(N)`. */
function computeImportHeaders(rows: string[][], hasHeaderRow: boolean, columnFallback: (index: number) => string): string[] {
  let columnCount = 0;
  for (const row of rows) columnCount = Math.max(columnCount, row.length);
  const headerRow = hasHeaderRow ? rows[0] : undefined;
  return Array.from({ length: columnCount }, (_, i) => headerRow?.[i] ?? columnFallback(i + 1));
}

/** Options for {@link useDataGridImportPreview}. */
export type UseDataGridImportPreviewOptions = {
  /** Builds the header shown for column N when the file has no header row. Default: `labels.io.columnFallback` of the enclosing grid, else the built-in label. */
  columnFallback?: ((index: number) => string) | undefined;
  /** Preselection defaults (see {@link ImportDefaults}). */
  defaults?: ImportDefaults | undefined;
  /** Size, row, column, cell, and unpacked-size bounds for every parse; omitted fields use `DEFAULT_IMPORT_LIMITS`. */
  limits?: ImportLimits | undefined;
  /** Reads the file instead of the built-in parser, for every parse (file load, delimiter, sheet). A file over `maxFileBytes` is rejected before the hook runs. Its rows must be arrays of strings inside `limits`, which are checked after the hook. `csvEncoding` does not apply. */
  parseFile?: ParseFile | undefined;
  /** Decodes a CSV file with this `TextDecoder` label instead of UTF-8; see `IMPORT_CSV_ENCODINGS` for the accepted labels. */
  csvEncoding?: ImportCsvEncoding | undefined;
  /** Receives a failed `checkImport` as an `import-failed` event, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /** Overrides the strings the hook reads, `columnFallback` and `checkFailed`, over the grid `labels.io`. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridIOLabels> | undefined;
  /** `"explicit"` maps nothing on load: every column starts `undecided`, and `defaults.defaultSkipColumns` and `defaults.mapColumn` do not run. Default `"auto"`. */
  mappingMode?: ImportMappingMode | undefined;
};

/** How the import maps file columns on load: `"auto"` matches them by header, `"explicit"` leaves each choice to the user. */
export type ImportMappingMode = "auto" | "explicit";

const MAX_SHEET_NAMES = 256;
const MAX_SHEET_NAME_CHARS = 255;

/** Up to {@link MAX_SHEET_NAMES} distinct strings from the first entries of `names`; a huge list is not scanned to the end. */
function uniqueSheetNames(names: readonly unknown[]): string[] {
  const unique = new Set<string>();
  const scanLimit = Math.min(names.length, MAX_SHEET_NAMES * 4);
  for (let index = 0; index < scanLimit && unique.size < MAX_SHEET_NAMES; index++) {
    const name = names[index];
    if (typeof name === "string") unique.add(name.slice(0, MAX_SHEET_NAME_CHARS));
  }
  return [...unique];
}

const CSV_DELIMITERS: readonly CsvDelimiter[] = [",", ";", "\t", "|"];

/** Keeps only the fields of a custom parse result that the dialog reads, and bounds the lists and strings in them. */
function sanitizeParsedFile(parsed: ParsedImportFile): ParsedImportFile {
  const delimiter = CSV_DELIMITERS.find((known) => known === parsed.delimiter);
  const sheetNames = Array.isArray(parsed.sheetNames) ? uniqueSheetNames(parsed.sheetNames) : undefined;
  const sheetName = typeof parsed.sheetName === "string" ? parsed.sheetName.slice(0, MAX_SHEET_NAME_CHARS) : undefined;
  return { rows: parsed.rows, delimiter, sheetNames, sheetName };
}

/** Replaces the built-in file parser; see {@link UseDataGridImportPreviewOptions.parseFile}. */
export type ParseFile = (
  file: File,
  ctx: { signal: AbortSignal; limits: ResolvedImportLimits; sheetName?: string | undefined; csvDelimiter?: CsvDelimiter | undefined; valueMode: ImportValueMode },
) => ParsedImportFile | Promise<ParsedImportFile>;

/** Rewrites or drops the data rows before they are mapped and built; see {@link UseDataGridImportPreviewResult.build}. */
export type ProcessImportRows = (
  payload: {
    /** The data rows, header row excluded. */
    rows: string[][];
    /** The header text of each source column. */
    headers: string[];
    mapping: ImportColumnMapping[];
    /** @deprecated Read `ctx.signal`, the second argument; removed in 3.0. */
    signal: AbortSignal;
  },
  ctx: GateContext,
) => string[][] | false | Promise<string[][] | false>;

/** Inputs of {@link UseDataGridImportPreviewResult.build} besides the file state the hook already holds. */
export type BuildImportOptions<TData> = Omit<BuildImportedRowsOptions<TData>, "dataRows" | "mapping" | "columns" | "cellTypes"> & {
  /** The columns the rows are built for. Default: the columns of the enclosing grid. */
  columns?: BuildImportedRowsOptions<TData>["columns"] | undefined;
  /** The cell types that parse each cell. Default: the resolved cell types of the enclosing grid, which `useDataGridCellTypes()` returns. */
  cellTypes?: Record<string, AnyCellType> | undefined;
  /** Runs on the data rows before the mapping is applied. `false` cancels the import: `build()` resolves `null`. The result is checked against the import limits. */
  processImportRows?: ProcessImportRows | undefined;
  /** Checks the built rows on your server before they are saved; the answer lands in `result.check`. A throw or a rejection gives `{ status: "failed" }` and goes to the hook's `onError`, else the grid's, as `import-failed`. Absent: no check. */
  checkImport?: CheckImport<TData> | undefined;
};

type MappingGate = { signal: AbortSignal; arm: () => void; stop: () => void; abort: () => void };

/** The `mapColumn` signal: aborts with `signal`, through {@link MappingGate.abort}, or through the grid's gate run (`gateTimeoutMs.mapColumn`) once {@link MappingGate.arm} holds it. */
function mappingGate(signal: AbortSignal, gates: GateTracker | null): MappingGate {
  const run = gates?.begin("mapColumn");
  const own = new AbortController();
  const stop = () => {
    if (run && gates) gates.settle(run);
  };
  return {
    signal: AbortSignal.any(run ? [signal, own.signal, run.signal] : [signal, own.signal]),
    arm: () => {
      if (run && gates) gates.hold(run);
    },
    stop,
    abort: () => {
      own.abort();
      stop();
    },
  };
}

/** Awaits a promised mapping until it settles or `gate` aborts; a rejected or timed-out `mapColumn` falls back to the built-in match so the dialog still opens. */
async function settleMapping(
  mapped: Promise<(string | null)[]>,
  fallback: () => (string | null)[],
  gate: MappingGate,
): Promise<(string | null)[]> {
  gate.arm();
  const aborted = new Promise<never>((_, reject) => gate.signal.addEventListener("abort", () => reject(gate.signal.reason), { once: true }));
  try {
    return await Promise.race([mapped, aborted]);
  } catch (error) {
    if (!gate.signal.aborted) reportCallbackError("mapColumn rejected, so the built-in column match is used:", error, "[data-grid-io]");
    // the mapColumn calls of the other headers can still run on the signal
    gate.abort();
    return fallback();
  } finally {
    gate.stop();
  }
}

/** The initial mapping of `importHeaders`; a throwing, rejected, or timed-out `mapColumn` falls back to the built-in match. */
function mapImportHeaders(
  importHeaders: readonly string[],
  gridColumns: readonly ImportTargetColumn[],
  options: Pick<ImportDefaults, "defaultSkipColumns" | "mapColumn">,
  gate: MappingGate,
): (string | null)[] | Promise<(string | null)[]> {
  const builtIn = () => applyImportOptions(importHeaders, gridColumns, { defaultSkipColumns: options.defaultSkipColumns });
  let mapped: ReturnType<typeof resolveImportMapping>;
  try {
    mapped = resolveImportMapping(importHeaders, gridColumns, { ...options, signal: gate.signal });
  } catch (error) {
    // a mapColumn call of an earlier header can still run on the signal
    gate.abort();
    reportCallbackError("mapColumn threw, so the built-in column match is used:", error, "[data-grid-io]");
    return builtIn();
  }
  if (isThenable(mapped)) return settleMapping(mapped, builtIn, gate);
  gate.stop();
  return mapped;
}

/** The target ids, the grid's column ids and accessor keys, and the fields of its first loaded row: a new column id reuses none. */
function takenColumnIds(targets: readonly ImportTargetColumn[], state: { columns: readonly { id: string; accessorKey?: unknown }[]; data: readonly unknown[] } | undefined): Set<string> {
  // "id": an empty grid shows no row fields, and createRow usually sets the row id there
  const taken = new Set(["id", ...targets.map((target) => target.id)]);
  for (const column of state?.columns ?? []) {
    taken.add(column.id);
    if (typeof column.accessorKey === "string") taken.add(column.accessorKey);
  }
  const row = state?.data.find((candidate) => candidate !== undefined);
  if (typeof row === "object" && row !== null) for (const key of Object.keys(row)) taken.add(key);
  return taken;
}

const toMapping = (matched: readonly (string | null)[]): ImportColumnMapping[] => matched.map((gridColumnId, importColumnIndex) => ({ importColumnIndex, gridColumnId }));
const undecidedMapping = (count: number): ImportColumnMapping[] => Array.from({ length: count }, (_, importColumnIndex) => ({ importColumnIndex, gridColumnId: null, undecided: true }));

type ParseExtra = { sheetName?: string | undefined; csvDelimiter?: CsvDelimiter | undefined };
type ParseContext = { custom: ParseFile | undefined; effectiveLimits: ResolvedImportLimits; limitOptions: ImportLimits; csvEncoding: ImportCsvEncoding | undefined; headerRowIndex: number; valueMode: ImportValueMode };

/** One parse: the consumer's `parseFile` (its result checked against the limits) or the built-in parser; rows above the header-row index are dropped. */
async function parseOnce(file: File, extra: ParseExtra, signal: AbortSignal | undefined, { custom, effectiveLimits, limitOptions, csvEncoding, headerRowIndex, valueMode }: ParseContext): Promise<ParsedImportFile> {
  let parsed: ParsedImportFile;
  if (custom) {
    if (file.size > effectiveLimits.maxFileBytes) throw new Error(FILE_TOO_LARGE_MESSAGE);
    let checked: ParsedImportFile;
    try {
      checked = await custom(file, { signal: signal ?? new AbortController().signal, limits: effectiveLimits, valueMode, ...extra });
    } catch (error) {
      if (!signal?.aborted && importErrorKey(error) === "errorParseFailed") reportCallbackError("parseFile failed, so the dialog shows errorParseFailed:", error, "[data-grid-io]");
      throw error;
    }
    if (typeof checked !== "object" || checked === null) throw new Error("invalid-import-rows");
    assertImportRows(checked.rows, effectiveLimits);
    parsed = sanitizeParsedFile(checked);
  } else {
    parsed = await parseImportFile(file, { ...limitOptions, csvEncoding, valueMode, ...extra, signal });
  }
  return headerRowIndex > 0 ? { ...parsed, rows: parsed.rows.slice(headerRowIndex) } : parsed;
}

type ColumnSource = NonNullable<ReturnType<typeof useOptionalDataGridColumnSource>>;
type BuildContext = {
  preview: ImportFileState | null;
  importRows: string[][];
  effectiveLimits: ResolvedImportLimits;
  gridColumns: ColumnSource["columns"] | undefined;
  gridCellTypes: ColumnSource["cellTypes"] | undefined;
  gridLabels: ReturnType<typeof useOptionalDataGridLabels>;
  storeApi: ReturnType<typeof useOptionalDataGridStoreApi>;
  checkFailedLabel: string;
  newColumns: readonly ImportNewColumn[];
  warnedNoPreviewRef: { current: boolean };
  onErrorRef: { current: ((event: GridErrorEvent) => void) | undefined };
};

/** The columns the build writes: `baseColumns` plus each new column they lack. */
function importBuildColumns<TData>(baseColumns: BuildImportedRowsOptions<TData>["columns"], newColumns: readonly ImportNewColumn[]): BuildImportedRowsOptions<TData>["columns"] {
  const known = new Set(baseColumns.map((column) => column.id));
  // a new column reads its own field, which TData does not declare
  const added = newColumns.filter((column) => !known.has(column.id)).map(({ id, header, type }) => ({ id, header, accessorKey: id, type }) as unknown as BuildImportedRowsOptions<TData>["columns"][number]);
  return added.length > 0 ? [...baseColumns, ...added] : baseColumns;
}

async function buildFromPreview<TData>(buildOptions: BuildImportOptions<TData>, { preview, importRows, effectiveLimits, gridColumns, gridCellTypes, gridLabels, storeApi, checkFailedLabel, newColumns, warnedNoPreviewRef, onErrorRef }: BuildContext): Promise<ImportBuildResult<TData> | null> {
  if (!preview) {
    if (process.env.NODE_ENV !== "production" && !warnedNoPreviewRef.current) {
      warnedNoPreviewRef.current = true;
      console.warn("[data-grid-io] build() ran before a file was loaded and returns null; call loadFile() first");
    }
    return null;
  }
  const { processImportRows, checkImport, columns, cellTypes, ...rest } = buildOptions;
  if (!(columns && cellTypes) && !gridColumns && process.env.NODE_ENV !== "production") console.warn("[data-grid-io] build() found no grid; pass `columns` and `cellTypes` or call it under a DataGridProvider");
  const signal = rest.signal ?? new AbortController().signal;
  // the store erases TData; the grid's columns read this hook's rows
  const baseColumns = columns ?? ((gridColumns ?? []) as BuildImportedRowsOptions<TData>["columns"]);
  const buildColumns = importBuildColumns(baseColumns, newColumns);
  const mapping = withNewColumnIds(preview.mapping, newColumns);
  const finish = async (dataRows: string[][]): Promise<ImportBuildResult<TData>> => {
    const built = await buildImportedRows<TData>({
      unreadableMessage: (gridLabels ?? DEFAULT_LABELS).grid.editorTextRejected,
      labels: gridLabels ?? undefined,
      ...rest,
      columns: buildColumns,
      // the store erases TData; the grid's cell types read this hook's rows
      cellTypes: (cellTypes ?? gridCellTypes ?? {}) as BuildImportedRowsOptions<TData>["cellTypes"],
      signal: rest.signal,
      dataRows,
      mapping,
    });
    if (!checkImport) return built;
    const ctx = { signal, mapping, fileName: preview.fileName, sheetName: preview.sheetName, rejected: built.rejected };
    const check = await runImportCheck(checkImport, built.rows, ctx, new Set(buildColumns.map((column) => column.id)), (error) =>
      emitAddonError(onErrorRef.current, storeApi, { code: "import-failed", message: checkFailedLabel, error }, () => {
        if (process.env.NODE_ENV !== "production") console.warn("[data-grid-io] checkImport failed", error);
      }),
    );
    if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
    return { ...built, check };
  };
  if (!processImportRows) return finish(importRows);
  const gate = { signal };
  const hooked = processImportRows(withPayloadSignal({ rows: importRows, headers: preview.importHeaders, mapping }, gate), gate);
  const accept = (result: string[][] | false): ImportBuildResult<TData> | null | Promise<ImportBuildResult<TData>> => {
    if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
    if (result === false) return null;
    assertImportRows(result, effectiveLimits, preview.hasHeaderRow ? 1 : 0);
    return finish(result);
  };
  return isThenable(hooked) ? Promise.resolve(hooked).then(accept) : accept(hooked);
}

/** The grid context and the resolved options of the import hook. */
function useImportContext(options: UseDataGridImportPreviewOptions) {
  const gridLabels = useOptionalDataGridLabels();
  const grid = useOptionalDataGridColumnSource();
  const gates = useOptionalDataGridGateTracker();
  const storeApi = useOptionalDataGridStoreApi();
  const mapGate = useCallback((signal: AbortSignal) => mappingGate(signal, gates), [gates]);
  const gridColumns = grid?.columns;
  const gridCellTypes = grid?.cellTypes;
  const localLabels = options.labels;
  const labelsIo = useMemo(() => withLocalLabels(gridLabels ?? DEFAULT_LABELS, "io", localLabels).io, [gridLabels, localLabels]);
  const columnFallback = options.columnFallback ?? labelsIo.columnFallback;
  const checkFailedLabel = labelsIo.checkFailed;
  const { defaults = {}, limits = {}, parseFile, csvEncoding } = options;
  const explicit = options.mappingMode === "explicit";
  return { gridLabels, storeApi, mapGate, gridColumns, gridCellTypes, columnFallback, checkFailedLabel, defaults, limits, parseFile, csvEncoding, explicit, onError: options.onError };
}

type ImportContext = ReturnType<typeof useImportContext>;

/** The preview state, the refs every async parse reads, and `parse` with its generation guard. */
function useParseState({ defaults, limits, parseFile, csvEncoding, onError }: ImportContext) {
  const [preview, setPreview] = useState<ImportFileState | null>(null);
  const [error, setError] = useState<ImportErrorKey | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  // kept for delimiter-override re-parses, which need the original file + target columns again.
  const currentFileRef = useRef<File | null>(null);
  const gridColumnsRef = useRef<readonly ImportTargetColumn[]>([]);
  // read at file load, so a column the import adds keeps its id on a second confirm
  const takenIdsRef = useRef<ReadonlySet<string>>(new Set());
  // aborts an in-flight file read when a newer load starts or the dialog resets.
  const parseControllerRef = useRef<AbortController | null>(null);
  // generation guard for every async parse (file load, sheet switch, delimiter override): a newer parse or reset wins over a slower older one.
  const parseGenerationRef = useRef(0);
  const { defaultHeaderRow = true } = defaults;
  const valueMode: ImportValueMode = defaults.valueMode === "raw" ? "raw" : "formatted";
  const headerRowIndex = typeof defaultHeaderRow === "number" ? Math.max(0, Math.floor(defaultHeaderRow) || 0) : 0;
  const initialHasHeaderRow = defaultHeaderRow !== false;
  // the header-row toggle as the async mapping steps read it; they cannot read a state updater's `prev`.
  const hasHeaderRowRef = useRef(initialHasHeaderRow);
  const parseFileRef = useRef(parseFile);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    parseFileRef.current = parseFile;
    onErrorRef.current = onError;
  });
  const { maxFileBytes, maxRows, maxColumns, maxCells, maxDecompressedBytes } = limits;
  const limitOptions = useMemo(
    () => ({ maxFileBytes, maxRows, maxColumns, maxCells, maxDecompressedBytes }),
    [maxFileBytes, maxRows, maxColumns, maxCells, maxDecompressedBytes],
  );

  useEffect(
    () => () => {
      parseGenerationRef.current += 1;
      parseControllerRef.current?.abort();
    },
    [],
  );

  const startParse = useCallback((): { generation: number; controller: AbortController } => {
    const generation = ++parseGenerationRef.current;
    parseControllerRef.current?.abort();
    const controller = new AbortController();
    parseControllerRef.current = controller;
    return { generation, controller };
  }, []);

  const effectiveLimits = useMemo<ResolvedImportLimits>(
    () => resolveImportLimits({ maxFileBytes, maxRows, maxColumns, maxCells, maxDecompressedBytes }),
    [maxFileBytes, maxRows, maxColumns, maxCells, maxDecompressedBytes],
  );

  const parse = useCallback(
    (file: File, extra: ParseExtra, signal?: AbortSignal): Promise<ParsedImportFile> =>
      parseOnce(file, extra, signal, { custom: parseFileRef.current, effectiveLimits, limitOptions, csvEncoding, headerRowIndex, valueMode }),
    [effectiveLimits, limitOptions, csvEncoding, headerRowIndex, valueMode],
  );
  const refs = { currentFileRef, gridColumnsRef, takenIdsRef, parseControllerRef, parseGenerationRef, hasHeaderRowRef, onErrorRef };
  return { preview, setPreview, error, setError, isParsing, setIsParsing, refs, initialHasHeaderRow, startParse, effectiveLimits, parse };
}

type ParseState = ReturnType<typeof useParseState>;

/** `reset`, the header mapping of a parse, and the header-row toggle. */
function useParseControls({ explicit, defaults, mapGate, columnFallback }: ImportContext, { setPreview, setError, setIsParsing, refs }: ParseState) {
  const { currentFileRef, gridColumnsRef, parseControllerRef, parseGenerationRef, hasHeaderRowRef } = refs;
  const { defaultSkipColumns, mapColumn } = defaults;
  const reset = useCallback(() => {
    parseGenerationRef.current += 1;
    parseControllerRef.current?.abort();
    setPreview(null);
    setError(null);
    setIsParsing(false);
    currentFileRef.current = null;
    gridColumnsRef.current = [];
  }, [parseGenerationRef, parseControllerRef, setPreview, setError, setIsParsing, currentFileRef, gridColumnsRef]);

  const mapHeaders = useCallback(
    (importHeaders: readonly string[], signal: AbortSignal): ImportColumnMapping[] | Promise<ImportColumnMapping[]> => {
      if (explicit) return undecidedMapping(importHeaders.length);
      const matched = mapImportHeaders(importHeaders, gridColumnsRef.current, { defaultSkipColumns, mapColumn }, mapGate(signal));
      return isThenable(matched) ? Promise.resolve(matched).then(toMapping) : toMapping(matched);
    },
    [defaultSkipColumns, mapColumn, mapGate, explicit, gridColumnsRef],
  );

  const setHasHeaderRow = useCallback(
    (hasHeaderRow: boolean) => {
      hasHeaderRowRef.current = hasHeaderRow;
      setPreview((prev) => {
        if (!prev) return prev;
        const importHeaders = computeImportHeaders(prev.rows, hasHeaderRow, columnFallback);
        return { ...prev, hasHeaderRow, importHeaders };
      });
    },
    [columnFallback, hasHeaderRowRef, setPreview],
  );
  return { reset, mapHeaders, setHasHeaderRow };
}

type ParseStep = { ctx: ImportContext; state: ParseState; mapHeaders: ReturnType<typeof useParseControls>["mapHeaders"]; generation: number; signal: AbortSignal };

/** The file load after `startParse`: parses `file`, then shows its preview unless a newer parse took over. */
async function loadParsedFile(file: File, gridColumns: readonly ImportTargetColumn[], { ctx, state, mapHeaders, generation, signal }: ParseStep): Promise<void> {
  const { currentFileRef, gridColumnsRef, takenIdsRef, parseGenerationRef, hasHeaderRowRef } = state.refs;
  const { setError, setPreview } = state;
  const parsed = await state.parse(file, { csvDelimiter: ctx.defaults.defaultDelimiter }, signal);
  if (generation !== parseGenerationRef.current) return; // superseded by a newer file load or a reset
  if (parsed.rows.length === 0) {
    setError("errorNoRows");
    setPreview(null);
    return;
  }
  currentFileRef.current = file;
  gridColumnsRef.current = gridColumns;
  takenIdsRef.current = takenColumnIds(gridColumns, ctx.storeApi?.getState());
  const hasHeaderRow = state.initialHasHeaderRow;
  hasHeaderRowRef.current = hasHeaderRow;
  const importHeaders = computeImportHeaders(parsed.rows, hasHeaderRow, ctx.columnFallback);
  const mapping = await mapHeaders(importHeaders, signal);
  if (generation !== parseGenerationRef.current) return; // superseded while mapColumn was pending
  setPreview({
    fileName: file.name,
    rows: parsed.rows,
    hasHeaderRow,
    importHeaders,
    mapping,
    delimiter: parsed.delimiter,
    sheetNames: parsed.sheetNames,
    sheetName: parsed.sheetName,
  });
}

type Reparse = { extra: ParseExtra; patch: (parsed: ParsedImportFile) => Partial<ImportFileState>; onEmpty: (parsed: ParsedImportFile) => void };

/** A re-parse after `startParse`: parses `file` with `extra` and maps its headers, unless a newer parse took over. */
async function reparseFile(file: File, { extra, patch, onEmpty }: Reparse, { ctx, state, mapHeaders, generation, signal }: ParseStep): Promise<void> {
  const { parseGenerationRef, hasHeaderRowRef } = state.refs;
  const parsed = await state.parse(file, extra, signal);
  if (generation !== parseGenerationRef.current) return; // superseded by a newer file load, sheet switch, or reset
  if (parsed.rows.length === 0) {
    onEmpty(parsed);
    return;
  }
  const importHeaders = computeImportHeaders(parsed.rows, hasHeaderRowRef.current, ctx.columnFallback);
  const mapped = mapHeaders(importHeaders, signal);
  const mapping = isThenable(mapped) ? await mapped : mapped;
  if (generation !== parseGenerationRef.current) return; // superseded while mapColumn was pending
  state.setPreview((prev) => (prev ? { ...prev, ...patch(parsed), rows: parsed.rows, importHeaders, mapping } : prev));
}

/** The delimiter and sheet switches, which parse the current file again. */
function useReparseSwitches(reparse: (extra: ParseExtra, patch: Reparse["patch"], onEmpty: Reparse["onEmpty"]) => Promise<void>, { setPreview, setError }: ParseState) {
  const setDelimiter = useCallback((delimiter: CsvDelimiter) => reparse({ csvDelimiter: delimiter }, () => ({ delimiter }), () => {}), [reparse]);

  const setSheetName = useCallback(
    (sheetName: string) =>
      reparse(
        { sheetName },
        (parsed) => ({ sheetName: parsed.sheetName }),
        (parsed) => {
          // empty sheet: the picker keeps the chosen name honest, the preview clears, Import stays disabled
          setPreview((prev) => (prev ? { ...prev, rows: [], importHeaders: [], mapping: [], sheetName: parsed.sheetName ?? sheetName } : prev));
          setError("errorNoRows");
        },
      ),
    [reparse, setPreview, setError],
  );
  return { setDelimiter, setSheetName };
}

/** The per-column mapping edits of the preview. */
function useMappingEdits(setPreview: ParseState["setPreview"]) {
  const setMapping = useCallback((importColumnIndex: number, gridColumnId: string | null) => {
    setPreview((prev) => {
      if (!prev) return prev;
      const mapping = prev.mapping.map((m) =>
        m.importColumnIndex === importColumnIndex ? { importColumnIndex, gridColumnId } : gridColumnId !== null && m.gridColumnId === gridColumnId ? { ...m, gridColumnId: null } : m,
      );
      return { ...prev, mapping };
    });
  }, [setPreview]);

  const setNewColumn = useCallback((importColumnIndex: number) => {
    setPreview((prev) => prev && { ...prev, mapping: prev.mapping.map((m) => (m.importColumnIndex === importColumnIndex ? { importColumnIndex, gridColumnId: null, newColumn: true } : m)) });
  }, [setPreview]);

  const skipUndecided = useCallback(() => {
    setPreview((prev) => prev && { ...prev, mapping: prev.mapping.map((m) => (m.undecided ? { importColumnIndex: m.importColumnIndex, gridColumnId: null } : m)) });
  }, [setPreview]);
  return { setMapping, setNewColumn, skipUndecided };
}

/** The data rows of the preview: the header row dropped, and the first rows the preview table shows. */
function useImportRows(preview: ImportFileState | null) {
  // keyed on the rows, not the preview: a mapping change keeps this identity
  const parsedRows = preview?.rows;
  const skipsHeaderRow = preview?.hasHeaderRow;
  const importRows = useMemo(() => (!parsedRows ? [] : skipsHeaderRow ? parsedRows.slice(1) : parsedRows), [parsedRows, skipsHeaderRow]);

  const previewRows = useMemo(() => importRows.slice(0, IMPORT_PREVIEW_ROW_COUNT), [importRows]);
  return { importRows, previewRows };
}

/**
 * Owns the parse -> preview -> column-mapping state for the import dialog. File I/O and header
 * matching are pure functions ({@link parseImportFile}, {@link applyImportOptions}); this hook only
 * sequences them and exposes editable dialog state (header-row toggle, delimiter, per-column mapping).
 *
 */
export function useDataGridImportPreview(options: UseDataGridImportPreviewOptions = {}): UseDataGridImportPreviewResult {
  const ctx = useImportContext(options);
  const { gridColumns, gridCellTypes, gridLabels, storeApi, checkFailedLabel, columnFallback } = ctx;
  const { defaultDelimiter } = ctx.defaults;
  const state = useParseState(ctx);
  const { preview, error, isParsing, setPreview, setError, setIsParsing, refs, initialHasHeaderRow, startParse, effectiveLimits, parse } = state;
  const { currentFileRef, takenIdsRef, parseControllerRef, parseGenerationRef, onErrorRef } = refs;
  const { reset, mapHeaders, setHasHeaderRow } = useParseControls(ctx, state);

  const loadFile = useCallback(async (file: File, gridColumns: readonly ImportTargetColumn[]) => {
    // a re-parse started while this file loads has no file to re-parse, so it cannot outlive this load
    currentFileRef.current = null;
    const { generation, controller } = startParse();
    setError(null);
    setIsParsing(true);
    try {
      await loadParsedFile(file, gridColumns, { ctx, state, mapHeaders, generation, signal: controller.signal });
    } catch (err) {
      const key = importErrorKey(err);
      if (key === null || generation !== parseGenerationRef.current) return; // superseded by a newer file or a dialog reset
      setError(key);
      setPreview(null);
    } finally {
      // a superseded (aborted) load must not clear the newer load's parsing state
      if (parseControllerRef.current === controller) setIsParsing(false);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- destructured option fields are the real deps; `defaults` itself is often a fresh object each render.
  }, [columnFallback, defaultDelimiter, initialHasHeaderRow, mapHeaders, parse, startParse, storeApi]);

  /** Parses the current file again with `extra` and maps its headers; `patch` adds the fields of the new parse to the preview. */
  const reparse = useCallback(
    async (extra: ParseExtra, patch: Reparse["patch"], onEmpty: Reparse["onEmpty"]) => {
      const file = currentFileRef.current;
      if (!file) return;
      const { generation, controller } = startParse();
      setError(null);
      setIsParsing(true);
      try {
        await reparseFile(file, { extra, patch, onEmpty }, { ctx, state, mapHeaders, generation, signal: controller.signal });
      } catch (err) {
        const key = importErrorKey(err);
        if (key === null) return;
        if (generation === parseGenerationRef.current) setError(key);
      } finally {
        if (generation === parseGenerationRef.current) setIsParsing(false);
      }
    },
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the step reads the render's parse state, whose fields are these deps
    [columnFallback, mapHeaders, parse, startParse],
  );

  const { setDelimiter, setSheetName } = useReparseSwitches(reparse, state);
  const { setMapping, setNewColumn, skipUndecided } = useMappingEdits(setPreview);
  const { importRows, previewRows } = useImportRows(preview);
  const newColumns = useMemo(() => (preview ? importNewColumns(preview.mapping, preview.importHeaders, importRows, takenIdsRef.current) : []), [preview, importRows, takenIdsRef]);

  const warnedNoPreviewRef = useRef(false);
  const build = useCallback(
    <TData,>(buildOptions: BuildImportOptions<TData>): Promise<ImportBuildResult<TData> | null> =>
      buildFromPreview(buildOptions, { preview, importRows, effectiveLimits, gridColumns, gridCellTypes, gridLabels, storeApi, checkFailedLabel, newColumns, warnedNoPreviewRef, onErrorRef }),
    [preview, importRows, effectiveLimits, gridColumns, gridCellTypes, gridLabels, storeApi, checkFailedLabel, newColumns, onErrorRef],
  );

  return { preview, error, isParsing, loadFile, setHasHeaderRow, setDelimiter, setSheetName, setMapping, setNewColumn, newColumns, skipUndecided, reset, previewRows, importRows, build };
}
