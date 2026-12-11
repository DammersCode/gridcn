import { searchTextReader, type CellAccessor } from "./build-view-index";
import type { SearchOptions } from "../types";
import { stripDiacritics } from "./strip-diacritics";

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
 * with `wholeCell`, the whole text), case-insensitive unless `matchCase`, accent-insensitive with
 * `ignoreDiacritics`. `null` for a blank search.
 */
export function createTextMatcher(search: string, options: SearchOptions & { ignoreDiacritics?: boolean | undefined } = {}): ((text: string) => boolean) | null {
  const trimmed = search.trim();
  if (trimmed === "") return null;
  const { matchCase = false, wholeCell = false, ignoreDiacritics = false } = options;
  if (ignoreDiacritics) {
    const fold = matchCase ? stripDiacritics : (text: string) => stripDiacritics(text.toLowerCase());
    const folded = fold(trimmed);
    return wholeCell ? (text) => fold(text) === folded : (text) => fold(text).includes(folded);
  }
  if (matchCase) return wholeCell ? (text) => text === trimmed : (text) => text.includes(trimmed);
  const needle = trimmed.toLowerCase();
  return wholeCell ? (text) => text.toLowerCase() === needle : (text) => text.toLowerCase().includes(needle);
}

/**
 * Finds every cell whose search text matches `search` (a literal substring, case-insensitive unless
 * `options.matchCase`; the whole text with `options.wholeCell`) across
 * `columnIds`, in row-major order — the order next/prev navigation and
 * highlight rendering expect. `maxMatches`, when given, early-exits the scan
 * the moment that many hits are collected (bounds worst-case work
 * at 100k+ rows for a common search term; omitted keeps the full scan).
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
  const isMatch = createTextMatcher(search, options);
  if (isMatch === null) return matches;

  const readSearchText = searchTextReader(accessor);
  for (let row = 0; row < rowCount; row++) {
    for (const columnId of columnIds) {
      if (isMatch(readSearchText(row, columnId))) {
        matches.push({ row, columnId });
        if (maxMatches !== undefined && matches.length >= maxMatches) return matches;
      }
    }
  }
  return matches;
}
