import { searchWords } from "../sort-filter/find-search-matches";
import { filterRows } from "../sort-filter/build-view-index";
import { fullViewOf, textAccessorFor, viewWindowOf, windowView } from "./compute";
import { isSettledPlainView, needleOf, sameIds } from "./search-view-cache";
import type { DataGridStoreState } from "./types";
import { viewFiltersOf, viewSearchOf, type ViewSearch } from "./view-filters";

/** A single word narrows by substring; several words or a quoted phrase do not, since a longer text can match fewer or other cells. */
const isOneWord = (text: string): boolean => {
  const words = searchWords(text);
  return words.length === 1 && words[0] === text.trim();
};

const needleOfSearch = (search: ViewSearch): string => needleOf(search.text, search.options.matchCase === true);

/**
 * The view of `next` taken from the view of `s`, when `next` only extends the substring search of `s`
 * under `searchMode="filter"`: every row the new search keeps already passed the old one, so only the
 * shown rows are tested again, in their sorted order. Null when the view of `s` is not a plain, settled
 * client view of the same data, sorts, and filters; the caller then rebuilds the view.
 */
export function narrowedSearchView(s: DataGridStoreState, next: DataGridStoreState): number[] | null {
  const before = viewSearchOf(s);
  const after = viewSearchOf(next);
  if (!before || !after || !isOneWord(before.text) || !isOneWord(after.text) || after.options.wholeCell || before.options.wholeCell || before.options.matchCase !== after.options.matchCase || before.options.ignoreDiacritics !== after.options.ignoreDiacritics) return null;
  if (!needleOfSearch(after).includes(needleOfSearch(before)) || !sameIds(before.columnIds, after.columnIds)) return null;
  // A pending, deferred, or stale row can sit where a rebuild would not put it.
  if (!isSettledPlainView(s) || s.data !== next.data || s.columns !== next.columns || s.sortState !== next.sortState) return null;
  if (s.filterState !== next.filterState || s.filterJoin !== next.filterJoin) return null;
  // Only the list of `next`: the memo keeps one list per filters, and the sync baseline holds this one.
  const searchNode = viewFiltersOf(next).at(-1);
  if (!searchNode) return null;
  const shown = fullViewOf(s.viewIndex);
  const kept = filterRows(textAccessorFor(next.columns, next.data, next.cellTypes, next.dataWrite), searchNode, shown);
  return windowView(kept.length === shown.length ? shown : kept, viewWindowOf(next), s.viewIndex);
}
