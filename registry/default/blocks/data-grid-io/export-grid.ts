import { sanitizeFormulaCell } from "@/registry/default/blocks/data-grid/data-grid";
import { warnDevOnce, columnLabelText, dataIndexAt, getSelectedViewRows, groupIndexAt, isPivotColumn, keepsCheckedRows, leafViewOf, pivotCellAt, pivotCellText, type DataGridReadState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { normalizeLimit } from "./normalize-limit";
import type { CsvDelimiter } from "./parse-import-file";
import {
  DEFAULT_SOURCE_MAX_BYTES,
  DEFAULT_SOURCE_MAX_ROWS,
  MAX_CELL_TEXT,
  NEVER_ABORTED,
  SLICE_ROWS,
  exportCellSize,
  exportRows,
  mapExportRow,
  resolveExportColumns,
  settlePending,
  sourceStateOf,
  type PendingCell,
  type ExportCell,
  type ExportCellContext,
  type ExportCellValue,
  type ExportProgress,
  type ExportResult,
  type ExportRowsOptions,
  type ExportSource,
  type ExportSourceContext,
  type FormatExportCell,
  type FormatExportCellSync,
} from "./export-source";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const BOM = String.fromCharCode(0xfeff);
const CSV_EOL = "\r\n";

/** Rows an Excel worksheet holds, header row included. */
const XLSX_MAX_ROWS = 1_048_576;

/** Cells one xlsx source export holds; the writer joins the sheet into one string. */
const XLSX_MAX_CELLS = 5_000_000;

const INVALID_SHEET_NAME = /[[\]:*?/\\]/;

export { MAX_CELL_TEXT, exportRows };

/** How an XLSX file is written: `"buffered"` builds the workbook in one call, `"stream"` serializes each slice of rows as it arrives. */
export type XlsxWriterMode = "buffered" | "stream";

/** Where an export delivers its file instead of the browser download. */
export type ExportOutput = (file: Blob, ctx: { fileName: string; format: "csv" | "xlsx"; signal: AbortSignal }) => void | Promise<void>;

/** Which rows an export covers; see {@link ExportGridOptions.scope}. */
export type ExportScope = "view" | "page" | "all" | "selection" | "checked-rows" | "ranges";

/** Column selection and cell formatting shared by every export. */
export type ExportShapeOptions<TData = unknown, TFormat = FormatExportCell<TData>> = {
  /** Header text per column id, replacing the column's label in the header row. A column without an entry keeps its label. */
  headers?: Readonly<Record<string, string>> | undefined;
  /** Column ids to export, in this order. Hidden grid columns are allowed. Default: the visible columns in view order. An unknown id throws a `RangeError` before any row is read or fetched. With `source`, the source receives the same ids as `columnIds`. */
  columns?: readonly string[] | undefined;
  /** Replaces the value of each exported cell. Runs once per cell after the cell type made its text (`text` holds that default). Return `null` or `undefined` for an empty cell. CSV writes numbers and booleans as text and Dates as ISO 8601; XLSX keeps numbers, booleans and Dates typed. Without `formatCell`, XLSX writes `number`, `date`, and `checkbox` columns typed and every other column as text. A string stays text, cut at 32,767 characters. A number that is not finite and an invalid Date make an empty cell. A throw rejects the export. `exportGrid` also accepts a hook that returns a promise: it awaits the promises of each slice of rows together, in groups of at most 10,000 cells, and `ctx.signal` aborts with the export. Load data for many cells in `source`; use an async hook for a value that one cell needs. */
  formatCell?: TFormat | undefined;
};

/** Options for {@link buildCsv}. `buildCsv` is synchronous: a `formatCell` that returns a promise throws a `TypeError`. */
export type BuildCsvOptions<TData = unknown> = ExportShapeOptions<TData, FormatExportCellSync<TData>> & {
  /** Row scope, same semantics as {@link ExportGridOptions.scope}; default 'view'. */
  scope?: ExportScope | undefined;
  /** Whether to emit a header row; default true. */
  includeHeaders?: boolean | undefined;
  /** CSV field delimiter; default ','. */
  csvDelimiter?: CsvDelimiter | undefined;
  /** Prefix the file with a UTF-8 BOM; default `true`. */
  csvBom?: boolean | undefined;
  /** Prefix formula-like cells with a single quote; default `true`. */
  sanitizeFormulas?: boolean | undefined;
  /** Same row cap as {@link ExportGridOptions.maxRows}. */
  maxRows?: number | undefined;
};

/** Options for {@link exportGrid}. */
export type ExportGridOptions<TData = unknown> = ExportShapeOptions<TData> & {
  /** Receives the finished file instead of the browser download. The grid builds no object URL. `fileName` carries the extension. A rejection rejects the export, and an aborted `signal` rejects before `output` runs. Works for loaded rows, `source`, and both formats. */
  output?: ExportOutput | undefined;
  /** 'xlsx' via lazily-imported hucre, or hand-rolled RFC4180 'csv' (default). */
  format?: "xlsx" | "csv" | undefined;
  /** 'view' (default) exports the current sort/filter order, every page of a paged grid; 'page' exports only the shown page; 'all' ignores view order and exports every row in `data` order; 'selection' exports only the selected rows, in view order; 'checked-rows' exports only the checked rows; 'ranges' exports only the rows the cell ranges cover, and ignores checked rows. */
  scope?: ExportScope | undefined;
  /** Whether to emit a header row; default true. */
  includeHeaders?: boolean | undefined;
  /** CSV field delimiter; default ','. Ignored for xlsx. */
  csvDelimiter?: CsvDelimiter | undefined;
  /**
   * Prefix the CSV with a UTF-8 BOM (`\uFEFF`); default `true`. Excel only detects UTF-8 when the
   * file starts with a BOM — without it, umlauts and other non-ASCII characters open as mojibake.
   * Set `false` when a downstream consumer chokes on a leading BOM character.
   */
  csvBom?: boolean | undefined;
  /**
   * Prefix formula-like CSV cells (leading `=`, `+`, `-`, `@`, their full-width forms, TAB, CR, or LF; plain numbers exempt) with
   * a single quote so Excel/LibreOffice/Sheets read them as text instead of executing them;
   * default `true`. Set `false` when a downstream consumer expects the raw string.
   * XLSX exports are unaffected (string cells never run as formulas).
   */
  sanitizeFormulas?: boolean | undefined;
  /** Download file name, without extension; default 'export'. */
  fileName?: string | undefined;
  /** How XLSX is written; default `"buffered"`. `"stream"` serializes each slice of 1,000 rows to XML as it arrives and drops the cell objects. The writer keeps the serialized rows until the file is built, so peak memory stays close to `"buffered"`. The file has the same cells, cut, sheet limits, `maxBytes`, and abort checks. Ignored for csv. */
  xlsxWriter?: XlsxWriterMode | undefined;
  /** Name of the single sheet inside the xlsx file; default 'Sheet1'. Ignored for csv. An invalid Excel sheet name (empty, over 31 characters, `[]:*?/\`, a leading or trailing `'`, `history` in any case) rejects. */
  sheetName?: string | undefined;
  /** Caps the number of data rows exported (the header row is not counted); when the scope exceeds the cap, the export is truncated with a dev-only warning. With `source` the default is 1,000,000, and an xlsx file also stops at the Excel sheet limit and at 5,000,000 cells. */
  maxRows?: number | undefined;
  /** Where the rows of the whole result come from, for a grid that holds one page or some loaded blocks. With `source` the export ignores `scope` and the held rows; the grid's `spec` goes to the source. Under pivot it writes the source columns and never reads the pivot view. */
  source?: ExportSource | undefined;
  /** With `source`: stop after the slice of rows that passes this many bytes of file text (xlsx: characters); default 256 MiB. The export keeps what it has and reports `truncated` when more rows follow. */
  maxBytes?: number | undefined;
  /** Cancels the export. The promise rejects with the signal's reason, no file downloads, and `output` does not run. */
  signal?: AbortSignal | undefined;
  /** With `source`: called after each batch with the running totals. */
  onProgress?: ((progress: ExportProgress) => void) | undefined;
};

export type { ExportCell, ExportCellContext, ExportCellValue, ExportProgress, ExportResult, ExportRowsOptions, ExportSource, ExportSourceContext, FormatExportCell, FormatExportCellSync };

const NEEDS_QUOTING_DEFAULT = /["\r\n;\t]/;

/** Quotes one RFC4180 CSV field when it contains the delimiter, a quote, a line break, `;`, or TAB; doubles internal quotes. */
export function quoteCsvField(value: string, delimiter: string): string {
  const needsQuoting = value.includes(delimiter) || NEEDS_QUOTING_DEFAULT.test(value);
  if (!needsQuoting) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

/** Options for {@link rowsToCsv}. */
export type RowsToCsvOptions = {
  /** Field separator. Default `","`. */
  delimiter?: string | undefined;
  /** Prefix formula-like fields with `'` (see `sanitizeFormulaCell`). Default `true`. */
  sanitizeFormulas?: boolean | undefined;
};

/**
 * Joins rows into an RFC4180 CSV string (CRLF line endings), quoting fields as needed. With
 * `sanitizeFormulas` (default `true`), formula-like fields get a leading `'` first (see `sanitizeFormulaCell`).
 */
export function rowsToCsv(rows: readonly (readonly string[])[], options: RowsToCsvOptions = {}): string {
  const { delimiter = ",", sanitizeFormulas = true } = options;
  // sanitize before quoting: the apostrophe prefix itself never needs quoting
  const field = (value: string) => quoteCsvField(sanitizeFormulas ? sanitizeFormulaCell(value) : value, delimiter);
  return rows.map((row) => row.map(field).join(delimiter)).join("\r\n");
}

/** Options for {@link buildExportRows}. */
export type BuildExportRowsOptions = {
  /** Cell text source: `'export'` uses the cell type's `toText` (CSV/XLSX), `'display'` uses `toDisplayText ?? toText` (print). Default `'export'`. */
  text?: "export" | "display" | undefined;
  /** Caps the number of data rows built (the header row is not counted). */
  maxRows?: number | undefined;
};

function checkedViewRows(selection: DataGridReadState["selection"]): number[] {
  const rows: number[] = [];
  for (const [start, end] of selection.rows.runs()) for (let row = start; row < end; row++) rows.push(row);
  return rows;
}

function rangeViewRows(selection: DataGridReadState["selection"]): number[] {
  const rows = new Set<number>();
  if (selection.current) {
    for (const { y, height } of [selection.current.range, ...selection.current.rangeStack]) for (let row = y; row < y + height; row++) rows.add(row);
  }
  return [...rows].sort((a, b) => a - b);
}

/**
 * Resolves the data indices a scope covers (lazy holes excluded): `'view'` walks the whole sorted and filtered view (every page, collapsed groups included, group rows left out)
 * (current sort/filter order), `'page'` walks the shown page only, `'all'` walks `data` as-is, `'selection'` walks only the selected
 * rows in view order.
 */
export function exportDataIndices(state: DataGridReadState, scope: ExportScope): number[] {
  const dataIndexOfViewRow = (viewRow: number) => dataIndexAt(state, viewRow) ?? -1;
  const scoped: readonly number[] =
    scope === "all"
      ? state.data.map((_, i) => i)
      : scope === "checked-rows"
        ? (state.treeChecks?.checked ?? checkedViewRows(state.selection).map(dataIndexOfViewRow))
        : scope === "ranges"
          ? rangeViewRows(state.selection).map(dataIndexOfViewRow)
          : scope === "selection"
            ? state.treeChecks
              ? [...new Set([...state.treeChecks.checked, ...rangeViewRows(state.selection).map(dataIndexOfViewRow)])]
              : getSelectedViewRows(state.selection, { checkedRowsOnly: keepsCheckedRows(state) }).map(dataIndexOfViewRow)
            : scope === "page"
              ? state.viewIndex
              : leafViewOf(state);
  // lazy grids keep `data` sparse and a grouped view holds group rows (entries below 0): skip both before any accessor runs
  return scoped.filter((dataRowIndex) => dataRowIndex >= 0 && state.data[dataRowIndex] !== undefined);
}

/** The rows an export builds: data indices, or under pivot the view rows of the pivot rows that hold their cells. */
type ExportRowPlan = { pivot: boolean; rows: number[] };

/** Resolves {@link ExportRowPlan} for `scope`. Under pivot every scope walks the shown rows; no pivot row is ever checked. */
export function exportRowPlan(state: DataGridReadState, scope: ExportScope): ExportRowPlan {
  if (!state.pivot) return { pivot: false, rows: exportDataIndices(state, scope) };
  const viewRows =
    scope === "checked-rows"
      ? checkedViewRows(state.selection)
      : scope === "ranges"
        ? rangeViewRows(state.selection)
        : scope === "selection"
          ? getSelectedViewRows(state.selection, { checkedRowsOnly: keepsCheckedRows(state) })
          : Array.from({ length: state.viewIndex.length }, (_, viewRow) => viewRow);
  const loaded = (viewRow: number) => {
    const groupIndex = groupIndexAt(state.viewIndex, viewRow);
    return groupIndex !== undefined && state.groupLayout?.rows[groupIndex]?.pivotCells !== undefined;
  };
  return { pivot: true, rows: viewRows.filter(loaded) };
}

/** One pivot row: the key text, then each pivot cell's text; XLSX keeps a pivot cell's number typed. Consumer cell hooks need a data row, so they do not run. */
function pivotExportRow(state: DataGridReadState, columns: readonly ExportColumn[], viewRow: number, text: "export" | "display", typed: boolean): ExportCell[] {
  return columns.map((column) => {
    const cell = typed ? pivotCellAt(state, viewRow, column) : undefined;
    return typeof cell === "number" ? cell : (pivotCellText(state, viewRow, column, text) ?? "");
  });
}

function buildPlanRows<TData>(state: DataGridReadState, plan: ExportRowPlan, text: "export" | "display", columns: readonly ExportColumn[], formatCell: FormatExportCellSync<TData> | undefined, typed: boolean): ExportCell[][] {
  return plan.pivot ? plan.rows.map((viewRow) => pivotExportRow(state, columns, viewRow, text, typed)) : buildRowsAt(state, plan.rows, text, columns, formatCell, typed);
}

/**
 * Resolves the rows to export via the cell-type pipeline, in the requested `scope` order. With
 * `options.text: "display"` the cell type's display text (`toDisplayText ?? toText`) is used; the
 * default `'export'` uses `toText` (CSV/XLSX). Every scope emits all visible columns, so a
 * row-shaped export always matches its header row. Hole rows (unloaded indices of a lazy grid's
 * sparse `data`) are skipped in every scope. `options.maxRows` caps the number of rows built.
 */
export function buildExportRows(state: DataGridReadState, scope: ExportScope, options: BuildExportRowsOptions = {}): string[][] {
  const { text = "export" } = options;
  const plan = exportRowPlan(state, scope);
  const maxRows = options.maxRows === undefined ? undefined : normalizeLimit(options.maxRows, Number.POSITIVE_INFINITY);
  return textRows(buildPlanRows(state, maxRows === undefined ? plan : { ...plan, rows: plan.rows.slice(0, maxRows) }, text, state.visibleColumns, undefined, false));
}

/** Rows built with `typed` off, whose cells are all text; a non-string comes from a cell type `toText` that breaks its contract. */
function textRows(rows: ExportCell[][]): string[][] {
  if (!isTextRows(rows)) throw new TypeError("[data-grid-io] a cell type toText returned a value that is not a string, so the text export stops. Return a string from toText.");
  return rows;
}

function isTextRows(rows: ExportCell[][]): rows is string[][] {
  return rows.every((row) => row.every((cell) => typeof cell === "string"));
}

function buildRowsAt<TData>(
  state: DataGridReadState,
  dataIndices: readonly number[],
  text: "export" | "display",
  columns: readonly ExportColumn[] = state.visibleColumns,
  formatCell?: FormatExportCellSync<TData>,
  typed = false,
): ExportCell[][] {
  // the store erases TData; formatCell reads the grid's own rows
  return dataIndices.map((dataRowIndex) => mapExportRow(state, columns, state.data[dataRowIndex] as TData, text, formatCell, typed));
}

/** {@link buildRowsAt} for a `formatCell` that can return promises: each slice of rows settles its promises before the next slice starts. */
async function buildRowsAtAsync<TData>(
  state: DataGridReadState,
  plan: ExportRowPlan,
  columns: readonly ExportColumn[],
  formatCell: FormatExportCell<TData> | undefined,
  typed: boolean,
  signal: AbortSignal,
  onSlice?: (rows: ExportCell[][]) => void,
): Promise<ExportCell[][]> {
  const rows: ExportCell[][] = [];
  for (let from = 0; from < plan.rows.length; from += SLICE_ROWS) {
    throwIfAborted(signal);
    const pending: PendingCell[] = [];
    const slice: ExportCell[][] = [];
    for (const ref of plan.rows.slice(from, from + SLICE_ROWS)) {
      // the store erases TData; formatCell reads the grid's own rows
      slice.push(plan.pivot ? pivotExportRow(state, columns, ref, "export", typed) : mapExportRow(state, columns, state.data[ref] as TData, "export", formatCell, typed, signal, pending));
    }
    if (pending.length > 0) await settlePending(pending, typed, signal);
    if (onSlice) onSlice(slice);
    else for (const row of slice) rows.push(row);
  }
  return rows;
}

type ExportColumn = DataGridReadState["visibleColumns"][number];

/** The columns and the rows to build: at most `maxRows` rows, with a dev-only warning when the scope exceeds the cap. */
function cappedExportPlan(state: DataGridReadState, scope: ExportScope, rawMaxRows: number | undefined, columnIds: readonly string[] | undefined, cap = "maxRows") {
  const maxRows = rawMaxRows === undefined ? undefined : normalizeLimit(rawMaxRows, Number.POSITIVE_INFINITY);
  const columns = resolveExportColumns(state, columnIds);
  const plan = exportRowPlan(state, scope);
  if (maxRows !== undefined && plan.rows.length > maxRows && process.env.NODE_ENV !== "production") warnDevOnce(`export truncated to ${maxRows} of ${plan.rows.length} rows (${cap})`, "[data-grid-io]");
  return { columns, plan: maxRows === undefined ? plan : { ...plan, rows: plan.rows.slice(0, maxRows) } };
}

function buildCappedExportRows<TData>(state: DataGridReadState, scope: ExportScope, rawMaxRows: number | undefined, shape: ExportShapeOptions<TData, FormatExportCellSync<TData>>, typed: boolean): ExportCell[][] {
  const { columns, plan } = cappedExportPlan(state, scope, rawMaxRows, shape.columns);
  return buildPlanRows(state, plan, "export", columns, shape.formatCell, typed);
}

function buildCappedExportRowsAsync<TData>(state: DataGridReadState, scope: ExportScope, rawMaxRows: number | undefined, shape: ExportShapeOptions<TData>, typed: boolean, signal: AbortSignal, onSlice?: (rows: ExportCell[][]) => void, cap?: string): Promise<ExportCell[][]> {
  const { columns, plan } = cappedExportPlan(state, scope, rawMaxRows, shape.columns, cap);
  return buildRowsAtAsync(state, plan, columns, shape.formatCell, typed, signal, onSlice);
}

/** Header row text for each exported column: the visible columns, or the columns named by `columnIds`. */
export function buildExportHeaders(state: DataGridReadState, columnIds?: readonly string[], overrides?: Readonly<Record<string, string>>): string[] {
  return resolveExportColumns(state, columnIds).map((column) => (overrides && Object.hasOwn(overrides, column.id) ? overrides[column.id] : undefined) ?? exportHeaderText(state, column));
}

/** A generated column under a key's header group reads `key / value`, so the flat header row keeps the key. */
function exportHeaderText(state: DataGridReadState, column: ExportColumn): string {
  const model = isPivotColumn(column) ? state.pivot?.groupModel : undefined;
  const groupId = model?.paths.get(column.id)?.[0];
  const group = groupId === undefined ? undefined : model?.groups.get(groupId)?.def;
  return group ? `${columnLabelText(group)} / ${columnLabelText(column)}` : columnLabelText(column);
}

/** Triggers a browser download of `blob` named `fileName`, via a temporary anchor + object URL (revoke deferred — see below). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Firefox/Safari read the blob URL asynchronously after click(); revoking on the same tick can truncate the download.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Options for {@link buildXlsx}. */
export type BuildXlsxOptions<TData = unknown> = ExportShapeOptions<TData> & {
  /** Row scope, same semantics as {@link ExportGridOptions.scope}; default 'view'. */
  scope?: ExportScope | undefined;
  /** Whether to emit a header row; default true. */
  includeHeaders?: boolean | undefined;
  /** Name of the single sheet inside the workbook; default 'Sheet1'. An invalid Excel sheet name (empty, over 31 characters, `[]:*?/\`, a leading or trailing `'`, `history` in any case) rejects. */
  sheetName?: string | undefined;
  /** Same row cap as {@link ExportGridOptions.maxRows}. */
  maxRows?: number | undefined;
  /** Passed to `formatCell` as `ctx.signal`; an aborted signal rejects the build between slices of rows. */
  signal?: AbortSignal | undefined;
  /** Same as {@link ExportGridOptions.xlsxWriter}; default `"buffered"`. */
  xlsxWriter?: XlsxWriterMode | undefined;
};

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function xlsxBlob(bytes: Uint8Array): Blob {
  // hucre types its output as ArrayBufferLike, but its writers never return a SharedArrayBuffer view
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: XLSX_TYPE });
}

/** Receives the rows of one sheet slice by slice and turns them into the file. */
type XlsxSink = { add(rows: readonly ExportCell[][]): void; finish(): Promise<Blob> };

async function createXlsxSink(name: string, mode: XlsxWriterMode | undefined): Promise<XlsxSink> {
  if (mode === "stream") {
    const { XlsxStreamWriter } = await import("./xlsx-writer");
    // no rollover and no header repeat: the file holds the same single sheet as the buffered writer
    const writer = new XlsxStreamWriter({ name, maxRowsPerSheet: Number.POSITIVE_INFINITY, repeatHeaders: false });
    return {
      add: (rows) => {
        for (const row of rows) writer.addRow(row);
      },
      finish: async () => xlsxBlob(await writer.finish()),
    };
  }
  const table: ExportCell[][] = [];
  return {
    add: (rows) => {
      for (const row of rows) table.push(row);
    },
    finish: async () => {
      const { writeXlsx } = await import("./xlsx-writer");
      return xlsxBlob(await writeXlsx({ sheets: [{ name, rows: table }] }));
    },
  };
}

const cutRow = (row: readonly ExportCell[]): ExportCell[] => row.map((cell) => (typeof cell === "string" ? cutCell(cell) : cell));

/**
 * Builds an xlsx `Blob` from the grid's state without triggering a download — for server uploads
 * or inspecting the workbook before it leaves the browser. Values go through each column's cell
 * type `toText` like `exportGrid`. Built-in `number`, `date`, and `checkbox` columns land typed, other columns as
 * string cells, never formulas; `formatCell` overrides both. hucre loads lazily.
 */
export async function buildXlsx<TData = unknown>(state: DataGridReadState, options: BuildXlsxOptions<TData> = {}): Promise<Blob> {
  const { scope = "view", includeHeaders = true, sheetName = "Sheet1", signal = NEVER_ABORTED } = options;
  const sink = await createXlsxSink(sheetName, options.xlsxWriter);
  if (includeHeaders) sink.add([cutRow(buildExportHeaders(state, options.columns, options.headers))]);
  const maxRows = xlsxMaxRows(options.maxRows, includeHeaders);
  const cap = maxRows < normalizeLimit(options.maxRows, Number.POSITIVE_INFINITY) ? "the Excel sheet limit" : undefined;
  await buildCappedExportRowsAsync(state, scope, maxRows, options, true, signal, (slice) => sink.add(slice.map(cutRow)), cap);
  return sink.finish();
}

/** `maxRows` cut to the data rows that fit one Excel worksheet. */
function xlsxMaxRows(maxRows: number | undefined, includeHeaders: boolean): number {
  return Math.min(maxRows === undefined ? Number.POSITIVE_INFINITY : normalizeLimit(maxRows, Number.POSITIVE_INFINITY), XLSX_MAX_ROWS - (includeHeaders ? 1 : 0));
}

/**
 * Builds a CSV `Blob` from the rows the grid holds, without a download. Synchronous; cells go
 * through each column's cell type `toText` like `exportGrid`, then `formatCell`.
 */
export function buildCsv<TData = unknown>(state: DataGridReadState, options: BuildCsvOptions<TData> = {}): Blob {
  const rows = textRows(buildCappedExportRows(state, options.scope ?? "view", options.maxRows, options, false));
  return csvBlob(state, rows, options);
}

function csvBlob(state: DataGridReadState, rows: string[][], options: Pick<BuildCsvOptions, "includeHeaders" | "csvDelimiter" | "csvBom" | "sanitizeFormulas" | "columns" | "headers">): Blob {
  const { includeHeaders = true, csvDelimiter = ",", csvBom = true, sanitizeFormulas = true } = options;
  const table = includeHeaders ? [buildExportHeaders(state, options.columns, options.headers), ...rows] : rows;
  return new Blob([(csvBom ? BOM : "") + rowsToCsv(table, { delimiter: csvDelimiter, sanitizeFormulas })], { type: "text/csv;charset=utf-8;" });
}

async function buildCsvAsync<TData>(state: DataGridReadState, options: ExportGridOptions<TData>, signal: AbortSignal): Promise<Blob> {
  const rows = textRows(await buildCappedExportRowsAsync(state, options.scope ?? "view", options.maxRows, options, false, signal));
  return csvBlob(state, rows, options);
}

function isValidSheetName(name: string): boolean {
  return name.length > 0 && name.length <= 31 && !INVALID_SHEET_NAME.test(name) && !name.startsWith("'") && !name.endsWith("'") && name.toLowerCase() !== "history";
}

function cutCell(text: string): string {
  return text.length > MAX_CELL_TEXT ? text.slice(0, MAX_CELL_TEXT) : text;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("The export was aborted.", "AbortError");
}

function loadedResult(state: DataGridReadState, scope: ExportScope, maxRows: number | undefined): ExportResult {
  const total = exportRowPlan(state, scope).rows.length;
  return { rowCount: maxRows === undefined ? total : Math.min(total, maxRows), truncated: maxRows !== undefined && total > maxRows };
}

type ExportDelivery = { fileName: string; output: ExportOutput | undefined; signal: AbortSignal };

async function deliver(blob: Blob, format: "csv" | "xlsx", { fileName, output, signal }: ExportDelivery): Promise<void> {
  throwIfAborted(signal);
  const file = `${fileName}.${format}`;
  if (output) await output(blob, { fileName: file, format, signal });
  else downloadBlob(blob, file);
}

/** Exports the rows `source` returns; CSV is written batch by batch, XLSX goes through the chosen `xlsxWriter`. */
async function exportFromSource<TData>(state: DataGridReadState, source: ExportSource, options: ExportGridOptions<TData>, delivery: ExportDelivery): Promise<ExportResult> {
  const { format = "csv", includeHeaders = true, csvDelimiter = ",", csvBom = true, sanitizeFormulas = true, sheetName = "Sheet1", onProgress } = options;
  const xlsx = format === "xlsx";
  if (xlsx && !isValidSheetName(sheetName)) throw new Error(`[data-grid-io] invalid xlsx sheet name: ${sheetName}`);
  const headers = buildExportHeaders(state, options.columns, options.headers).map(cutCell);
  const requested = normalizeLimit(options.maxRows, DEFAULT_SOURCE_MAX_ROWS);
  const maxRows = xlsx ? Math.min(requested, XLSX_MAX_ROWS - (includeHeaders ? 1 : 0), Math.floor(XLSX_MAX_CELLS / Math.max(headers.length, 1))) : requested;
  const run: ExportRowsOptions<TData> = {
    source,
    columns: options.columns,
    formatCell: options.formatCell,
    typed: xlsx,
    maxRows,
    maxBytes: normalizeLimit(options.maxBytes, DEFAULT_SOURCE_MAX_BYTES),
    signal: delivery.signal,
    onProgress,
  };

  if (!xlsx) {
    const parts: Blob[] = [new Blob([csvBom ? BOM : ""])];
    let started = false;
    const append = (rows: readonly (readonly string[])[]): number => {
      if (rows.length === 0) return 0;
      const text = (started ? CSV_EOL : "") + rowsToCsv(rows, { delimiter: csvDelimiter, sanitizeFormulas });
      started = true;
      const part = new Blob([text]);
      parts.push(part);
      return part.size;
    };
    if (includeHeaders) append([headers]);
    const result = await exportRows<TData, string>(state, run, append);
    await deliver(new Blob(parts, { type: "text/csv;charset=utf-8;" }), "csv", delivery);
    return result;
  }

  const sink = await createXlsxSink(sheetName, options.xlsxWriter);
  if (includeHeaders) sink.add([headers]);
  const result = await exportRows<TData, ExportCell>(state, run, (rows) => {
    let size = 0;
    const cuts = rows.map(cutRow);
    for (const cut of cuts) for (const cell of cut) size += exportCellSize(cell);
    sink.add(cuts);
    return size;
  });
  await deliver(await sink.finish(), "xlsx", delivery);
  return result;
}

/**
 * Serializes the grid to CSV or XLSX and triggers a download, or hands the file to `output`.
 * Values go through each column's cell type `toText` (never raw values) unless `formatCell`
 * replaces them. hucre is loaded lazily (dynamic `import()`) so the dependency never loads for
 * CSV-only consumers.
 */
export async function exportGrid<TData = unknown>(state: DataGridReadState, options: ExportGridOptions<TData> = {}): Promise<ExportResult> {
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  try {
    return await runExport(state, options, signal);
  } catch (error) {
    controller.abort(error);
    throw error;
  }
}

async function runExport<TData>(state: DataGridReadState, options: ExportGridOptions<TData>, signal: AbortSignal): Promise<ExportResult> {
  const { source, output, format = "csv", scope = "view", fileName = "export" } = options;
  const delivery: ExportDelivery = { fileName, output, signal };
  if (source) return exportFromSource(sourceStateOf(state), source, options, delivery);
  const maxRows = options.maxRows === undefined ? undefined : normalizeLimit(options.maxRows, Number.POSITIVE_INFINITY);
  if (format === "csv") {
    await deliver(await buildCsvAsync(state, { ...options, maxRows }, signal), "csv", delivery);
    return loadedResult(state, scope, maxRows);
  }

  await deliver(await buildXlsx(state, { ...options, maxRows, signal }), "xlsx", delivery);
  return loadedResult(state, scope, xlsxMaxRows(maxRows, options.includeHeaders ?? true));
}
