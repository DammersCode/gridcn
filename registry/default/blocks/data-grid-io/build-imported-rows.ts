import type { AnyColumnDef, CellType, ColumnDef, GateContext } from "@/registry/default/blocks/data-grid/data-grid";
import type { ValidateBatchItem, ValidateResult } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { dateCellType, numberCellType } from "@/registry/default/blocks/data-grid/data-grid";
import { isThenable, parseWithHook, reportCallbackErrorOnce, resolveColumnValidate, runValidateBatch, safeFromText, settleHookFailure, setCellValue, UNPARSEABLE_MESSAGE, validateContextsFor } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { cellOriginOf } from "./cell-origin";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** One import-column -> grid-column mapping entry; `null` skips the import column. */
export type ImportColumnMapping = { importColumnIndex: number; gridColumnId: string | null };

/** Above this row count, `buildImportedRows` yields between chunks so the dialog stays responsive and Cancel can land. */
export const IMPORT_CHUNK_THRESHOLD_ROWS = 5_000;

/** Rows processed per chunk once {@link IMPORT_CHUNK_THRESHOLD_ROWS} is exceeded. */
const CHUNK_SIZE = 2_000;

/** One import cell whose value failed `column.validate`: the cell is cleared with its cell type's `clearValue()`, and the row is still imported. */
export type ImportRejectedCell = {
  /** 0-based index into `dataRows` (header row excluded). */
  rowIndex: number;
  /** 0-based index of the source column in the import file. */
  importColumnIndex: number;
  /** The grid column the value was mapped to and cleared in. */
  gridColumnId: string;
  /** The validator's reason, cut at {@link MAX_REJECTED_MESSAGE_LENGTH} characters. */
  message?: string | undefined;
};

/** Longest validator message an {@link ImportRejectedCell} keeps. */
export const MAX_REJECTED_MESSAGE_LENGTH = 200;

/** Replaces `cellType.fromText` for one import cell. The returned value still goes through the column's `validate`. */
export type ProcessCellFromText<TData> = (
  text: string,
  ctx: {
    /** The row as `createRow` returned it. */
    row: TData;
    column: ColumnDef<TData, unknown, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    source: "import";
    signal: AbortSignal;
    /** The column's own parser, for the cells you do not change. */
    fromText: (text: string) => unknown;
  },
) => unknown;

/** Result of {@link buildImportedRows}: the built rows plus every rejected (cleared) cell. */
export type BuildImportedRowsResult<TData> = {
  rows: TData[];
  /** Cells whose value failed `column.validate` and was cleared. Their rows are still built. */
  rejected: ImportRejectedCell[];
  /** Cells of `validationMode: "warn"` columns whose value failed validation. The value stays in its row, uncleared. */
  flagged: ImportRejectedCell[];
};

/** Inputs for {@link buildImportedRows}. */
export type BuildImportedRowsOptions<TData> = {
  /** The `message` of a rejected or flagged cell whose text no `fromText` could read; the hook passes `labels.grid.editorTextRejected`. Absent: the English built-in text. */
  unreadableMessage?: string | undefined;
  /** Data rows only (header row, if any, already excluded by the caller). */
  dataRows: readonly string[][];
  mapping: readonly ImportColumnMapping[];
  // `any`, not `unknown`: the function-or-schema union of `validate` stays bivariant only as `any`.
  columns: readonly ColumnDef<TData, unknown, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  cellTypes: Record<string, CellType<TData, unknown, unknown>>;
  /** Builds a fresh row for import row `index`; required — the dialog never writes to the grid store directly. A promise makes the build a Promise; a rejection rejects it. `ctx.signal` is `options.signal`. */
  createRow: (index: number, ctx: GateContext) => TData | Promise<TData>;
  /** Parses one cell instead of `cellType.fromText`; may return a promise, which makes the build asynchronous. Its value is validated like any other. */
  processCellFromText?: ProcessCellFromText<TData> | undefined;
  /** Checked between chunks on the chunked path (above {@link IMPORT_CHUNK_THRESHOLD_ROWS} rows, or with `processCellFromText`) and after an async `createRow`; an aborted signal throws `"import-cancelled"`. A small synchronous build ignores it. */
  signal?: AbortSignal | undefined;
  /** The rows the import joins. `unique()` compares each imported value with them and with the other imported rows. The default append passes the grid's `data`. Default `[]`. */
  existingRows?: readonly TData[] | undefined;
  /** Runs once per built row after the build parses its cells, like the grid's `validateRow`. A verdict entry for a mapped column clears that cell and lands in `rejected`; an entry for an unmapped column lands in `flagged` with `importColumnIndex` `-1`. A throw or a rejection gives that row no verdict; the first throw and the first rejection per function go to `reportError`. Rows run in chunks, so `signal` cancels between chunks. */
  validateRow?: ((row: TData, rowId: string, ctx: GateContext) => Record<string, string> | null | undefined | Promise<Record<string, string> | null | undefined>) | undefined;
  /** The id `validateRow` receives for built row `index`. Default: `String(index)`. */
  getRowId?: ((row: TData, index: number) => string) | undefined;
};

/** One import cell awaiting its validation verdict: where it goes, and what to write if the value is rejected. */
type ImportCell = {
  rowIndex: number;
  importColumnIndex: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same TValidate erasure as BuildImportedRowsOptions.columns.
  column: ColumnDef<any, unknown, any>;
  cellType: ClearsValue;
  warn: boolean;
};

/** Thrown from the chunked path when `options.signal` is aborted between chunks. */
export const IMPORT_CANCELLED_MESSAGE = "import-cancelled";

/**
 * Builds `TData` rows from parsed import rows: one `createRow(index)` per row, then each mapped
 * cell is parsed through its column's cell type `fromText` and checked by `column.validate` (or the
 * cell type's `validate`) — invalid values are cleared via `clearValue()` rather than dropping the
 * whole row, and every rejected cell is listed in the result's `rejected`.
 *
 * Only a cell that is still the parser's own text reads a currency or percent `format` in its locale;
 * any other cell parses without `format` and `locale`, a formatted xlsx number whose text is not a plain number imports its stored number, and a `date` column imports the stored date of an xlsx cell in a date format.
 *
 * Always returns a Promise, and a throw rejects it. Imports above {@link IMPORT_CHUNK_THRESHOLD_ROWS} rows
 * (or with `processCellFromText`) are built in chunks that yield to the event loop, so the dialog repaints
 * and `options.signal` can cancel between chunks. Async validators run with the shared chunked concurrency cap.
 *
 * The function form's second argument is the row as `createRow` returned it, not the row with this
 * import row's earlier columns already folded in — validating a whole import row concurrently and
 * validating it left to right cannot both be true, and the fresh row is the predictable one.
 */
export async function buildImportedRows<TData>(options: BuildImportedRowsOptions<TData>): Promise<BuildImportedRowsResult<TData>> {
  const built = await buildNow(options);
  const result = options.validateRow ? await validateBuiltRows(built, options, options.validateRow) : built;
  const { unreadableMessage } = options;
  if (unreadableMessage === undefined) return result;
  const named = (cells: ImportRejectedCell[]) => cells.map((cell) => (cell.message === UNPARSEABLE_MESSAGE ? { ...cell, message: unreadableMessage } : cell));
  return { ...result, rejected: named(result.rejected), flagged: named(result.flagged) };
}

/** Validation yields to the event loop after this much work; a timer turn costs up to 16 ms on Windows. */
const VALIDATE_YIELD_AFTER_MS = 40;

type ClearsValue = { clearValue(options?: unknown): unknown };

function clearedValue(cellType: ClearsValue, column: AnyColumnDef): unknown {
  const value = cellType.clearValue(column.options);
  // a native promise only: a foreign thenable is a plain value, and its then must not run
  if (Object.prototype.toString.call(value) !== "[object Promise]") return value;
  void Promise.prototype.then.call(value, undefined, () => {});
  throw new TypeError(`[data-grid-io] clearValue of cell type "${column.type ?? "text"}" returned a promise, so the import stops. Return the empty value synchronously.`);
}

type Verdict = Record<string, string> | null | undefined;

/** Runs `validateRow` over the built rows, `CHUNK_SIZE` rows at a time. A verdict reads only the keys of known columns, so a hostile object costs at most one lookup per column. */
async function validateBuiltRows<TData>(
  built: BuildImportedRowsResult<TData>,
  options: BuildImportedRowsOptions<TData>,
  validateRow: NonNullable<BuildImportedRowsOptions<TData>["validateRow"]>,
): Promise<BuildImportedRowsResult<TData>> {
  const { rows, rejected, flagged } = built;
  const { columns, cellTypes, mapping, signal = NEVER_ABORTED, getRowId = (_row, index) => String(index) } = options;
  const gateCtx: GateContext = { signal };
  const importIndexOf = new Map<string, number>();
  for (const m of mapping) if (m.gridColumnId !== null && !importIndexOf.has(m.gridColumnId)) importIndexOf.set(m.gridColumnId, m.importColumnIndex);

  let lastYield = performance.now();
  for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
    if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
    const end = Math.min(start + CHUNK_SIZE, rows.length);
    const verdicts = new Array<Verdict>(end - start);
    const settling: Promise<void>[] = [];
    for (let offset = 0; offset < end - start; offset++) {
      const row = rows[start + offset]!;
      let rowId: string;
      try {
        rowId = getRowId(row, start + offset);
      } catch (error) {
        reportCallbackErrorOnce(getRowId, "import getRowId threw", "getRowId threw during an import, so the row gets no verdict:", error);
        continue;
      }
      try {
        const verdict = validateRow(row, rowId, gateCtx);
        if (isThenable(verdict)) {
          const onRejected = (error: unknown) => {
            if (!signal.aborted) reportCallbackErrorOnce(validateRow, "import validateRow rejected", "validateRow rejected during an import, so the row gets no verdict:", error);
          };
          settling.push(Promise.resolve(verdict as Promise<Verdict>).then((value) => void (verdicts[offset] = value), onRejected));
        } else verdicts[offset] = verdict;
      } catch (error) {
        reportCallbackErrorOnce(validateRow, "import validateRow threw", "validateRow threw during an import, so the row gets no verdict:", error);
      }
    }
    if (settling.length > 0) await Promise.all(settling);
    if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
    verdicts.forEach((verdict, offset) => {
      if (!verdict || typeof verdict !== "object") return;
      const rowIndex = start + offset;
      for (const column of columns) {
        if (!Object.hasOwn(verdict, column.id) || typeof verdict[column.id] !== "string") continue;
        const message = verdict[column.id]!.slice(0, MAX_REJECTED_MESSAGE_LENGTH);
        const importColumnIndex = importIndexOf.get(column.id);
        const cellType = cellTypes[column.type ?? "text"];
        if (importColumnIndex === undefined || !cellType) {
          flagged.push({ rowIndex, importColumnIndex: -1, gridColumnId: column.id, message });
          continue;
        }
        // as never: setCellValue is typed against this column's own TData/TValue, which TS can't unify with the generic TData/unknown here
        rows[rowIndex] = setCellValue(rows[rowIndex] as never, column as never, clearedValue(cellType, column as AnyColumnDef) as never) as TData;
        rejected.push({ rowIndex, importColumnIndex, gridColumnId: column.id, message });
      }
    });
    if (performance.now() - lastYield > VALIDATE_YIELD_AFTER_MS) {
      await yieldToEventLoop();
      lastYield = performance.now();
    }
  }
  return built;
}

/** Calls `createRow` once per row; a throw drops the rejections of the rows it already started and leaves, so the build reports once. */
function startRows<TData>(count: number, createRow: BuildImportedRowsOptions<TData>["createRow"], signal: AbortSignal): (TData | Promise<TData>)[] {
  const gateCtx: GateContext = { signal };
  const created: (TData | Promise<TData>)[] = [];
  try {
    for (let index = 0; index < count; index++) created.push(createRow(index, gateCtx));
    return created;
  } catch (error) {
    for (const row of created) if (isThenable(row)) void Promise.resolve(row).then(undefined, () => {});
    throw error;
  }
}

function buildNow<TData>(options: BuildImportedRowsOptions<TData>): BuildImportedRowsResult<TData> | Promise<BuildImportedRowsResult<TData>> {
  const { dataRows, mapping, columns, cellTypes, createRow, signal, processCellFromText, existingRows = [] } = options;
  const columnsById = new Map(columns.map((column) => [column.id, column] as const));
  const seenColumns = new Set<string>();
  const warnedColumns = new Set<string>();
  const activeMappings = mapping.filter((m): m is { importColumnIndex: number; gridColumnId: string } => {
    if (m.gridColumnId === null) return false;
    if (!seenColumns.has(m.gridColumnId)) {
      seenColumns.add(m.gridColumnId);
      return true;
    }
    if (process.env.NODE_ENV !== "production" && !warnedColumns.has(m.gridColumnId)) {
      warnedColumns.add(m.gridColumnId);
      console.warn(`[data-grid-io] buildImportedRows: grid column "${m.gridColumnId}" is mapped by more than one import column - the first mapping wins`);
    }
    return false;
  });

  if (dataRows.length > IMPORT_CHUNK_THRESHOLD_ROWS || processCellFromText) {
    return buildImportedRowsChunked(dataRows, activeMappings, columnsById, cellTypes, createRow, signal ?? new AbortController().signal, existingRows, processCellFromText);
  }

  const created = startRows(dataRows.length, createRow, signal ?? NEVER_ABORTED);
  if (created.some((row) => isThenable(row))) {
    return Promise.all(created).then((rows) => {
      if (signal?.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
      return finishSmallImport(dataRows, activeMappings, columnsById, cellTypes, rows, existingRows);
    });
  }
  return finishSmallImport(dataRows, activeMappings, columnsById, cellTypes, created as TData[], existingRows);
}

function finishSmallImport<TData>(
  dataRows: readonly string[][],
  activeMappings: readonly ResolvedMapping[],
  columnsById: ReadonlyMap<string, ColumnDef<TData, unknown, any>>, // eslint-disable-line @typescript-eslint/no-explicit-any
  cellTypes: Record<string, CellType<TData, unknown, unknown>>,
  rows: TData[],
  existingRows: readonly TData[],
): BuildImportedRowsResult<TData> | Promise<BuildImportedRowsResult<TData>> {
  const rejected: ImportRejectedCell[] = [];
  const flagged: ImportRejectedCell[] = [];
  const { items, cells } = buildCellsForRange(dataRows, 0, dataRows.length, activeMappings, columnsById, cellTypes, rows);
  attachValidateContexts(items, cells, existingRows);
  const results = runValidateBatch(items);
  if (results instanceof Promise) return results.then((resolved) => ({ rows: writeCells(rows, cells, items, resolved, rejected, flagged), rejected, flagged }));
  return { rows: writeCells(rows, cells, items, results, rejected, flagged), rejected, flagged };
}

// a cell type with this key reads zone-less `yyyy-mm-ddThh:mm:ss.sss` as wall time, so a stored workbook date imports with its time
const READS_STORED_DATE = Symbol.for("gridcn.reads-stored-date");

/** The text a cell type reads for a stored workbook date, whose UTC fields hold the wall time of the sheet. */
function storedDateText(cellType: { fromText: unknown }, date: Date): string | undefined {
  if (cellType.fromText === dateCellType.fromText) return date.toISOString().slice(0, 10);
  return (cellType as { [READS_STORED_DATE]?: unknown })[READS_STORED_DATE] === true ? date.toISOString().slice(0, 23) : undefined;
}

/** One resolved mapping entry: the source column index paired with its target column definition. */
type ResolvedMapping = { importColumnIndex: number; gridColumnId: string };

/** Gives each function `validate` the imported cells of its column as the batch, over the rows the import joins. */
function attachValidateContexts(items: ValidateBatchItem[], cells: readonly ImportCell[], existingRows: readonly unknown[]): void {
  const contexts = validateContextsFor(existingRows, cells.map((cell) => cell.column as AnyColumnDef), cells.map((cell, i) => ({ columnId: cell.column.id, row: items[i]!.row, value: items[i]!.value })));
  cells.forEach((cell, i) => (items[i]!.ctx = contexts.get(cell.column.id)));
}

/** Builds `rows[start, end)`'s validation items/cells against the already-created `rows` array. */
function buildCellsForRange<TData>(
  dataRows: readonly string[][],
  start: number,
  end: number,
  activeMappings: readonly ResolvedMapping[],
  columnsById: ReadonlyMap<string, ColumnDef<TData, unknown, any>>, // eslint-disable-line @typescript-eslint/no-explicit-any
  cellTypes: Record<string, CellType<TData, unknown, unknown>>,
  rows: TData[],
  processCellFromText?: ProcessCellFromText<TData>,
  signal: AbortSignal = NEVER_ABORTED,
): { items: ValidateBatchItem[]; cells: ImportCell[] } {
  const items: ValidateBatchItem[] = [];
  const cells: ImportCell[] = [];
  for (let rowIndex = start; rowIndex < end; rowIndex++) {
    const sourceRow = dataRows[rowIndex]!; // start/end are within dataRows.length by construction
    for (const { importColumnIndex, gridColumnId } of activeMappings) {
      const column = columnsById.get(gridColumnId);
      if (!column) continue;
      const cellType = cellTypes[column.type ?? "text"];
      if (!cellType) continue;

      const text = sourceRow[importColumnIndex] ?? "";
      const origin = cellOriginOf(sourceRow, importColumnIndex, text);
      const plainOptions = withoutLocaleReading(cellType, column.options);
      const options = origin === "file-text" ? column.options : plainOptions;
      const parseText =
        typeof origin === "number" && cellType.fromText === numberCellType.fromText && !readsAsPlainNumber(text)
          ? String(origin)
          : (origin instanceof Date && storedDateText(cellType, origin)) || text;
      // as never: validate is typed against this column's own TData/TValue, which TS can't unify with the generic TData/unknown here — safe since column and row/value are all this same import's TData.
      const columnValidate = resolveColumnValidate(column as AnyColumnDef, cellType);
      const parsed = processCellFromText
        ? parseWithHook("processCellFromText", () => processCellFromText(text, { row: rows[rowIndex] as TData, column, source: "import", signal, fromText: (raw) => (raw === text ? cellType.fromText(parseText, options) : cellType.fromText(raw, plainOptions)) }), columnValidate, { scope: processCellFromText, aborted: () => signal.aborted })
        : safeFromText(cellType, parseText, options, columnValidate);
      items.push({ validate: parsed.validate as never, value: parsed.value, row: rows[rowIndex] });
      cells.push({ rowIndex, importColumnIndex, column, cellType, warn: column.validationMode === "warn" });
    }
  }
  return { items, cells };
}

function readsAsPlainNumber(text: string): boolean {
  try {
    numberCellType.fromText(text, undefined);
    return true;
  } catch {
    return false;
  }
}

const plainOptionsOf = new WeakMap<object, unknown>();

/** The options without `format` and `locale` when the format is currency or percent, or the type is the built-in number, so text that is not the file's own reads in the plain number grammar. */
function withoutLocaleReading(cellType: { fromText: unknown }, options: unknown): unknown {
  const own = options as { format?: { style?: unknown } | undefined; locale?: unknown } | undefined;
  const style = own?.format?.style;
  const localeNumber = cellType.fromText === numberCellType.fromText && (own?.format !== undefined || own?.locale !== undefined);
  if (style !== "currency" && style !== "percent" && !localeNumber) return options;
  let plain = plainOptionsOf.get(options as object);
  if (plain === undefined) plainOptionsOf.set(options as object, (plain = { ...(options as object), format: undefined, locale: undefined }));
  return plain;
}

const NEVER_ABORTED = new AbortController().signal;

/** Awaits every item whose value a `processCellFromText` hook returned as a promise. */
async function settleItemValues(items: ValidateBatchItem[]): Promise<void> {
  const pending: Promise<void>[] = [];
  items.forEach((item, index) => {
    if (isThenable(item.value)) pending.push(Promise.resolve(item.value).then((value) => void (items[index] = settleHookFailure({ ...items[index]!, value }))));
  });
  if (pending.length > 0) await Promise.all(pending);
}

/** Yields to the event loop; a chunk boundary for both the main-thread-block fix and the Cancel affordance. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

/**
 * Large-import path: parses, validates, and writes {@link CHUNK_SIZE} rows at a time, yielding between
 * chunks so the dialog repaints and `signal` can cancel. A column whose function `validate` or
 * `validateMany` can read the batch, such as `unique()`, makes it parse every chunk first, so the batch
 * is the whole import; validation still runs one chunk at a time.
 */
async function buildImportedRowsChunked<TData>(
  dataRows: readonly string[][],
  activeMappings: readonly ResolvedMapping[],
  columnsById: ReadonlyMap<string, ColumnDef<TData, unknown, any>>, // eslint-disable-line @typescript-eslint/no-explicit-any
  cellTypes: Record<string, CellType<TData, unknown, unknown>>,
  createRow: (index: number, ctx: GateContext) => TData | Promise<TData>,
  signal: AbortSignal,
  existingRows: readonly TData[],
  processCellFromText?: ProcessCellFromText<TData>,
): Promise<BuildImportedRowsResult<TData>> {
  const created = startRows(dataRows.length, createRow, signal);
  const rows = created.some((row) => isThenable(row)) ? await Promise.all(created) : (created as TData[]);
  const rejected: ImportRejectedCell[] = [];
  const flagged: ImportRejectedCell[] = [];

  // holding every chunk costs memory per cell, so only a column that can read the batch pays it
  const wholeImportBatch = activeMappings.some(({ gridColumnId }) => {
    const column = columnsById.get(gridColumnId);
    return typeof column?.validate === "function" || column?.validateMany !== undefined;
  });
  const held: { items: ValidateBatchItem[]; cells: ImportCell[] }[] = [];
  for (let start = 0; start < dataRows.length; start += CHUNK_SIZE) {
    if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
    const chunk = buildCellsForRange(dataRows, start, Math.min(start + CHUNK_SIZE, dataRows.length), activeMappings, columnsById, cellTypes, rows, processCellFromText, signal);
    await settleItemValues(chunk.items);
    if (wholeImportBatch) held.push(chunk);
    else {
      if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
      attachValidateContexts(chunk.items, chunk.cells, existingRows);
      writeCells(rows, chunk.cells, chunk.items, await runValidateBatch(chunk.items), rejected, flagged);
    }
    await yieldToEventLoop();
  }
  if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
  if (held.length > 0) {
    attachValidateContexts(
      held.flatMap((chunk) => chunk.items),
      held.flatMap((chunk) => chunk.cells),
      existingRows,
    );
    let lastYield = performance.now();
    for (const { items, cells } of held) {
      if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
      writeCells(rows, cells, items, await runValidateBatch(items), rejected, flagged);
      if (performance.now() - lastYield > VALIDATE_YIELD_AFTER_MS) {
        await yieldToEventLoop();
        lastYield = performance.now();
      }
    }
    if (signal.aborted) throw new Error(IMPORT_CANCELLED_MESSAGE);
  }

  return { rows, rejected, flagged };
}

function rejectionMessage(result: ValidateResult): string | undefined {
  if (!("error" in result) || typeof result.error !== "string" || result.error === "") return undefined;
  return result.error.slice(0, MAX_REJECTED_MESSAGE_LENGTH);
}

/**
 * Folds each verdict into its row: the validator's output on success, the cell type's `clearValue()`
 * on rejection (the rejected cell is appended to `rejected`). `cells` is grouped by `rowIndex`
 * (built in mapping order per row), so a run of
 * consecutive plain-`accessorKey` cells for the same row is merged into one spread instead of one
 * spread per cell — this was the measured hot spot, one spread + 2 temp objects per cell at scale.
 * The run is flushed (a) before a `setValue` cell in the same row, so `setValue` still sees every
 * earlier cell's write, exactly as the un-merged left-to-right spreads did, and (b) at each row
 * boundary. A column with a custom `setValue` keeps writing through `setCellValue` per cell, since
 * only `setValue` knows how to fold its own value into the row.
 */
function writeCells<TData>(
  rows: TData[],
  cells: readonly ImportCell[],
  items: readonly { value: unknown }[],
  results: readonly ValidateResult[],
  rejected: ImportRejectedCell[],
  flagged: ImportRejectedCell[],
): TData[] {
  let pendingRow = -1;
  let pendingPatch: Record<string, unknown> | null = null;
  const flush = () => {
    if (pendingPatch === null) return;
    // as TData: TData is generic here, but pendingPatch's keys are this same TData's own accessorKeys — mirrors setCellValue's own accessorKey-spread branch.
    rows[pendingRow] = { ...rows[pendingRow], ...pendingPatch } as TData;
    pendingPatch = null;
  };

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!; // i < cells.length by loop condition
    const result = results[i];
    if (!result) continue;
    const isRejected = "error" in result;
    const keepsValue = isRejected && cell.warn && !result.thrown;
    if (isRejected) (keepsValue ? flagged : rejected).push({ rowIndex: cell.rowIndex, importColumnIndex: cell.importColumnIndex, gridColumnId: cell.column.id, message: rejectionMessage(result) });
    const value = keepsValue ? items[i]!.value : isRejected ? clearedValue(cell.cellType, cell.column as AnyColumnDef) : result.value;

    if (cell.rowIndex !== pendingRow) flush();
    pendingRow = cell.rowIndex;

    if (!cell.column.setValue && cell.column.accessorKey) {
      pendingPatch ??= {};
      pendingPatch[cell.column.accessorKey] = value;
      continue;
    }
    flush();
    // as never: setCellValue is typed against this column's own TData/TValue, which TS can't unify with the generic TData/unknown here — safe since column and row/value are all this same import's TData.
    rows[cell.rowIndex] = setCellValue(rows[cell.rowIndex] as never, cell.column as never, value as never) as TData;
  }
  flush();
  return rows;
}
