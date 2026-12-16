import { searchTextReader, type CellAccessor } from "./build-view-index";
import type { SearchOptions } from "../types";
import { foldOf } from "./strip-diacritics";

/** One search hit, in row-major order, for highlight and next/prev navigation. A hit on a data row carries its `rowId`; a hit under a closed tree parent has `row: -1`, and `reveal(rowId)` opens it. */
export type SearchMatch = { row: number; columnId: string; rowId?: string | undefined };

/** The search hit that a find cursor stays on: its row id and column id. */
export type SearchHit = { rowId: string; columnId: string };

/** The index of `hit` in `matches` nearest to `stored`, or -1 when the hit is gone. Rows that share an id give equal hits, so the stored index wins over the first copy. */
export function followSearchHit(matches: readonly SearchMatch[], hit: SearchHit | null, stored: number): number {
  if (hit === null) return -1;
  let found = -1;
  matches.forEach((match, i) => {
    if (match.rowId === hit.rowId && match.columnId === hit.columnId && (found === -1 || Math.abs(i - stored) < Math.abs(found - stored))) found = i;
  });
  return found;
}

/**
 * The cell-text predicate behind the quick search: the trimmed `search` as a literal substring (or,
 * with `wholeCell`, the whole text), case-insensitive unless `matchCase`, without the accent marks
 * U+0300 to U+036F with `ignoreDiacritics`. `null` for a blank search.
 */
export function createTextMatcher(search: string, options: SearchOptions & { ignoreDiacritics?: boolean | undefined } = {}): ((text: string) => boolean) | null {
  const trimmed = search.trim();
  if (trimmed === "") return null;
  const fold = foldOf(options);
  const needle = fold(trimmed);
  // A text of only marks U+0300 to U+036F folds to "", which every text contains.
  if (needle === "") return null;
  return options.wholeCell ? (text) => fold(text) === needle : (text) => fold(text).includes(needle);
}

/** Most words of one search; later words are dropped. */
const MAX_SEARCH_WORDS = 32;

// The server query layer keeps a copy of this rule; a parity test pins the two.
const SEARCH_WORD = /["“”„«「]([^"“”„«»「」]*)["“”»」]|(\S+)/g;

/**
 * The words of a search: split on whitespace, with a quoted phrase kept as one word without its quotes.
 * The quotes are `"…"`, `“…”`, `”…”`, `„…“`, `«…»` and `「…」`. Repeated words count once, and words past
 * {@link MAX_SEARCH_WORDS} are dropped.
 */
export function searchWords(search: string): string[] {
  const words = [...search.matchAll(SEARCH_WORD)].map((match) => match[1] ?? match[2] ?? "").filter((word) => word.trim() !== "");
  return [...new Set(words)].slice(0, MAX_SEARCH_WORDS);
}

/** Whether `search` is one word that reads as typed: no spaces, no quotes taken off, not blank. */
export function isLiteralWord(search: string): boolean {
  const words = searchWords(search);
  return words.length === 1 && words[0] === search.trim();
}

/** One cell-text predicate per word of `search`, or `null` for a blank search; with `byWord: false` the whole search is one word. */
export function createWordMatchers(search: string, options: SearchOptions & { ignoreDiacritics?: boolean | undefined } = {}): ((text: string) => boolean)[] | null {
  const words = options.byWord === false ? [search] : searchWords(search);
  const matchers = words.flatMap((word) => createTextMatcher(word, options) ?? []);
  return matchers.length > 0 ? matchers : null;
}

/** The columns of one row whose text matches any word; `null` when some word matches no cell of the row. */
export function matchedColumns(matchers: readonly ((text: string) => boolean)[], columnIds: readonly string[], textOf: (columnId: string) => string): string[] | null {
  const found = new Set<number>();
  const columns: string[] = [];
  for (const columnId of columnIds) {
    const text = textOf(columnId);
    let hit = false;
    matchers.forEach((matches, word) => {
      if (matches(text)) {
        found.add(word);
        hit = true;
      }
    });
    if (hit) columns.push(columnId);
  }
  return found.size === matchers.length ? columns : null;
}

/**
 * Finds every cell of `columnIds` that matches a word of `search`, in the rows where each word matches
 * some cell (one word with `options.byWord: false`), in row-major order: the order next/prev navigation
 * and highlight rendering expect. A word matches as a substring, case-insensitive unless
 * `options.matchCase`, the whole text with `options.wholeCell`, and without the accent marks
 * U+0300 to U+036F with `options.ignoreDiacritics`. `maxMatches`, when given, stops the scan once that many hits are
 * collected; omitted keeps the full scan.
 */
export function findSearchMatches(
  rowCount: number,
  accessor: CellAccessor,
  search: string,
  columnIds: string[],
  maxMatches?: number,
  options?: SearchOptions & { ignoreDiacritics?: boolean | undefined },
): SearchMatch[] {
  const matches: SearchMatch[] = [];
  const matchers = createWordMatchers(search, options);
  if (matchers === null) return matches;

  const readSearchText = searchTextReader(accessor);
  const [only] = matchers;
  if (only && matchers.length === 1) {
    // the one-word scan is the hot path at 100k rows, so it allocates nothing per row
    for (let row = 0; row < rowCount; row++) {
      for (const columnId of columnIds) {
        if (!only(readSearchText(row, columnId))) continue;
        matches.push({ row, columnId });
        if (maxMatches !== undefined && matches.length >= maxMatches) return matches;
      }
    }
    return matches;
  }
  for (let row = 0; row < rowCount; row++) {
    for (const columnId of matchedColumns(matchers, columnIds, (id) => readSearchText(row, id)) ?? []) {
      matches.push({ row, columnId });
      if (maxMatches !== undefined && matches.length >= maxMatches) return matches;
    }
  }
  return matches;
}
