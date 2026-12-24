import { numberCellType, type AnyColumnDef, type CellPatch, type CellRef, type SearchOptions } from "@/registry/default/blocks/data-grid/data-grid";
import { createTextMatcher, dataIndexOf, stripDiacritics, fullViewOf, isColumnReadOnly, isUnparseable, reportCallbackErrorOnce, safeFromText, selectionContainsCell, selectionRects, toSafeText, type DataGridReadState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { fieldOf, at, isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";

/** Longest find or replacement text; longer input is cut. */
export const MAX_REPLACE_INPUT_LENGTH = 1_000;
/** Longest text one replaced cell can reach. */
export const MAX_REPLACED_CELL_LENGTH = 100_000;
const DEFAULT_REPLACE_ALL_LIMIT = 10_000;
const MAX_REPLACE_ALL_LIMIT = 100_000;

/** The most cells one plan can target after `replaceAllLimit` is applied: default 10,000, clamped to 1..100,000. */
export function resolveReplaceLimit(replaceAllLimit: number | undefined): number {
  return Math.min(Math.max(Math.floor(replaceAllLimit ?? DEFAULT_REPLACE_ALL_LIMIT) || 1, 1), MAX_REPLACE_ALL_LIMIT);
}

/** What `planReplace` reads from the grid. */
export type ReplaceState = Pick<DataGridReadState, "data" | "viewIndex" | "visibleColumns" | "cellTypes" | "getRowId" | "selection">;

/** The options of one replace: the search options, the scope, and the cell limit. */
export type ReplaceOptions = SearchOptions & {
  /** Ignores the accent marks U+0300 to U+036F, as the grid's `ignoreDiacritics` does. */
  ignoreDiacritics?: boolean | undefined;
  /** `"view"` (default) covers the rows the sort and filter leave, every page of a paged grid. It skips hidden columns and `searchable: false` or `selectable: false` columns. `"selection"` covers the selected cells. */
  scope?: "view" | "selection" | undefined;
  /** Most cells one plan targets; default 10,000, clamped to 1..100,000. */
  replaceAllLimit?: number | undefined;
  /** Leaves out the cells it returns `true` for; a continuation passes the cells an earlier plan replaced. */
  skip?: ((ref: CellRef) => boolean) | undefined;
};

/** Why a cell is not replaced; `"hidden"` marks a `processReplace` patch on a hidden column, which the panel never writes. */
export type ReplaceSkipReason = "readOnly" | "unparseable" | "too-long" | "no-occurrence" | "hidden";

/** The cell writes of one replace and the cells it skipped. */
export type ReplacePlan = {
  patches: CellPatch[];
  skipped: { ref: CellRef; reason: ReplaceSkipReason }[];
  /** True when the limit stopped the scan and more cells match. */
  remaining: boolean;
};

type ColumnPlan = {
  column: AnyColumnDef;
  readValue: (row: unknown) => unknown;
  readText: (value: unknown) => string;
  fromText: (text: string, partial?: boolean) => { value: unknown; unparseable: boolean };
  isEmpty: (value: unknown) => boolean;
};

/** Options without `format` and `locale` for the built-in number type: a partial replace keeps the stored text's plain grammar. */
function partialReplaceOptions(cellType: ReplaceState["cellTypes"][string], options: unknown): unknown {
  return cellType.fromText === numberCellType.fromText ? { ...(isRecord(options) ? options : {}), format: undefined, locale: undefined } : options;
}

function planColumn(column: AnyColumnDef, cellTypes: ReplaceState["cellTypes"]): ColumnPlan | null {
  const cellType = cellTypes[column.type ?? "text"];
  if (!cellType || cellType.activate) return null;
  const toText = cellType.toSearchText ?? cellType.toText;
  const options = column.options;
  const partialOptions = partialReplaceOptions(cellType, options);
  const { accessorFn, accessorKey } = column;
  return {
    column,
    readValue: accessorFn ? (row) => accessorFn(row) : (row) => (typeof row === "object" && row !== null && accessorKey !== undefined ? fieldOf(row, accessorKey) : undefined),
    readText: (value) => {
      if (value == null) return "";
      try {
        return toSafeText(toText(value, options));
      } catch (error) {
        reportCallbackErrorOnce(toText, "toText", "a cell type's toText threw, so the raw value is shown:", error, "[data-grid-find-replace]");
        return toSafeText(value);
      }
    },
    fromText: (text, partial = false) => {
      const parsed = safeFromText(cellType, text, partial ? partialOptions : options, undefined);
      return { value: parsed.value, unparseable: isUnparseable(parsed) };
    },
    isEmpty: (value) => cellType.isEmpty(value),
  };
}

/** Folds `text` for matching: lowercase unless `matchCase`, and without the accent marks U+0300 to U+036F with `ignoreDiacritics`. */
const foldOf = (matchCase: boolean, ignoreDiacritics: boolean) => (text: string): string => {
  const lower = matchCase ? text : text.toLowerCase();
  return ignoreDiacritics ? stripDiacritics(lower) : lower;
};

/** Folds `text` for matching; `sourceAt` maps each folded index to its source index when folding changed the length. */
function foldText(text: string, fold: (text: string) => string, ignoreDiacritics: boolean): { folded: string; sourceAt: number[] | null } {
  const whole = fold(text);
  // Stripping the marks U+0300 to U+036F can shrink and grow one text at once, so only a plain case fold keeps equal lengths aligned.
  if (whole.length === text.length && (!ignoreDiacritics || whole === text.toLowerCase())) return { folded: whole, sourceAt: null };
  const parts: string[] = [];
  const sourceAt: number[] = [];
  let i = 0;
  for (const char of text) {
    const lowered = fold(char);
    parts.push(lowered);
    for (let k = 0; k < lowered.length; k++) sourceAt.push(i);
    i += char.length;
  }
  return { folded: parts.join(""), sourceAt };
}

/** Replaces every occurrence of `needle` in `text`; `null` when the result would pass the cell cap, `found: false` when no whole-character occurrence exists. */
function replaceOccurrences(text: string, needle: string, replacement: string, fold: (text: string) => string, ignoreDiacritics: boolean): { text: string; found: boolean } | null {
  const target = fold(needle);
  // An empty target matches at every index, so the scan below would never end.
  if (target === "") return { text, found: false };
  const { folded, sourceAt } = foldText(text, fold, ignoreDiacritics);
  const startsOnChar = (map: readonly number[], hit: number) => hit === 0 || hit === folded.length || map[hit - 1] !== map[hit];
  const spans: [number, number][] = [];
  let projected = text.length;
  for (let from = 0; ; ) {
    const hit = folded.indexOf(target, from);
    if (hit === -1) break;
    const end = hit + target.length;
    if (sourceAt && !(startsOnChar(sourceAt, hit) && startsOnChar(sourceAt, end))) {
      from = hit + 1;
      continue;
    }
    const start = sourceAt ? at(sourceAt, hit) : hit;
    const stop = sourceAt ? (end === folded.length ? text.length : at(sourceAt, end)) : end;
    spans.push([start, stop]);
    projected += replacement.length - (stop - start);
    if (projected > MAX_REPLACED_CELL_LENGTH) return null;
    from = end;
  }
  let out = "";
  let cursor = 0;
  for (const [start, stop] of spans) {
    out += text.slice(cursor, start) + replacement;
    cursor = stop;
  }
  return { text: out + text.slice(cursor), found: spans.length > 0 };
}

/**
 * Plans a replace over the grid: the cells whose search text matches `find`, each with the value
 * its type parses from the replaced text. Pure — the caller writes the patches. Hole rows, pinned
 * rows, hidden columns, `searchable: false` and `selectable: false` columns, and filtered-out rows never appear; read-only
 * cells and results the type cannot parse are reported in `skipped`.
 */
export function planReplace(
  state: ReplaceState,
  find: string,
  replacement: string,
  options: ReplaceOptions & { only?: CellRef | undefined } = {},
): ReplacePlan {
  const plan: ReplacePlan = { patches: [], skipped: [], remaining: false };
  const needle = find.slice(0, MAX_REPLACE_INPUT_LENGTH).trim();
  const isMatch = createTextMatcher(needle, options);
  if (isMatch === null) return plan;

  const { matchCase = false, wholeCell = false, ignoreDiacritics = false, scope = "view", only, skip } = options;
  const fold = foldOf(matchCase, ignoreDiacritics);
  const to = replacement.slice(0, MAX_REPLACE_INPUT_LENGTH);
  const limit = resolveReplaceLimit(options.replaceAllLimit);
  const columns = state.visibleColumns.map((column) => planColumn(column, state.cellTypes));

  const visit = (colIndex: number, rowId: string, row: unknown): boolean => {
    const entry = columns[colIndex];
    if (!entry || entry.column.searchable === false || entry.column.selectable === false) return true;
    const text = entry.readText(entry.readValue(row));
    if (!isMatch(text)) return true;
    const ref = { rowId, columnId: entry.column.id };
    if (skip?.(ref)) return true;
    if (isColumnReadOnly(entry.column, row, state)) {
      plan.skipped.push({ ref, reason: "readOnly" });
      return true;
    }
    const replaced = wholeCell ? { text: to, found: true } : replaceOccurrences(text, needle, to, fold, ignoreDiacritics);
    if (replaced === null) {
      plan.skipped.push({ ref, reason: "too-long" });
      return true;
    }
    if (!replaced.found) {
      plan.skipped.push({ ref, reason: "no-occurrence" });
      return true;
    }
    const next = replaced.text;
    if (next === text) return true;
    const { value, unparseable } = entry.fromText(next, !wholeCell && next !== to);
    if (unparseable || (next.trim() !== "" && entry.isEmpty(value))) {
      plan.skipped.push({ ref, reason: "unparseable" });
      return true;
    }
    if (plan.patches.length >= limit) {
      plan.remaining = true;
      return false;
    }
    plan.patches.push({ ...ref, value });
    return true;
  };

  const { data } = state;
  const onlySelected = scope === "selection";
  const viewIndex = onlySelected ? state.viewIndex : fullViewOf(state.viewIndex);
  let firstRow = 0;
  let endRow = viewIndex.length;
  if (onlySelected) {
    const rects = selectionRects(state.selection, viewIndex.length, columns.length);
    firstRow = rects.reduce((first, rect) => Math.min(first, rect.y), endRow);
    endRow = rects.reduce((end, rect) => Math.max(end, rect.y + rect.height), 0);
  }
  for (let viewRow = Math.max(firstRow, 0); viewRow < Math.min(endRow, viewIndex.length); viewRow++) {
    const dataIndex = dataIndexOf(viewIndex, viewRow);
    const row = dataIndex === undefined ? undefined : data[dataIndex];
    if (dataIndex === undefined || row === undefined) continue;
    const rowId = state.getRowId(row, dataIndex);
    if (only && only.rowId !== rowId) continue;
    for (let col = 0; col < columns.length; col++) {
      if (only && only.columnId !== state.visibleColumns[col]?.id) continue;
      if (onlySelected && !selectionContainsCell(state.selection, { row: viewRow, col })) continue;
      if (!visit(col, rowId, row)) return plan;
    }
    if (only) return plan;
  }
  return plan;
}

/**
 * Parses each string patch value the `processReplace` hook returns for a cell that does not hold a string, with the
 * column's `fromText`. An unparseable value drops the patch and lands in `skipped`.
 */
export function parseReturnedPatches(
  state: Pick<ReplaceState, "data" | "visibleColumns" | "cellTypes" | "getRowId">,
  patches: readonly CellPatch[],
): Pick<ReplacePlan, "patches" | "skipped"> {
  const wanted = new Set(patches.filter((patch) => typeof patch.value === "string").map((patch) => patch.rowId));
  const rows = new Map<string, unknown>();
  if (wanted.size > 0) {
    state.data.forEach((row, index) => {
      if (row === undefined) return;
      const id = state.getRowId(row, index);
      if (wanted.has(id) && !rows.has(id)) rows.set(id, row);
    });
  }
  const columns = new Map<string, ColumnPlan | null>();
  const out: CellPatch[] = [];
  const skipped: ReplacePlan["skipped"] = [];
  for (const patch of patches) {
    if (typeof patch.value !== "string" || !rows.has(patch.rowId)) {
      out.push(patch);
      continue;
    }
    if (!columns.has(patch.columnId)) {
      const column = state.visibleColumns.find((candidate) => candidate.id === patch.columnId);
      columns.set(patch.columnId, column ? planColumn(column, state.cellTypes) : null);
    }
    const entry = columns.get(patch.columnId);
    const current = entry?.readValue(rows.get(patch.rowId));
    if (!entry || current == null || typeof current === "string") {
      out.push(patch);
      continue;
    }
    const { value, unparseable } = entry.fromText(patch.value);
    if (unparseable) skipped.push({ ref: { rowId: patch.rowId, columnId: patch.columnId }, reason: "unparseable" });
    else out.push({ ...patch, value });
  }
  return { patches: out, skipped };
}
