import { makeFilterNodeTest } from "../sort-filter/build-view-index";
import { fullViewOf, textAccessorFor, viewWindowOf, windowView } from "./compute";
import { treeViewActive } from "./group-patch";
import type { DataGridStoreState } from "./types";
import { viewFiltersOf, viewSearchOf, type ViewSearch } from "./view-filters";

const needleOf = (search: ViewSearch): string => (search.options.matchCase ? search.text.trim() : search.text.trim().toLowerCase());

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * The view of `next` taken from the view of `s`, when `next` only extends the substring search of `s`
 * under `searchMode="filter"`: every row the new search keeps already passed the old one, so only the
 * shown rows are tested again, in their sorted order. Null when the view of `s` is not a plain, settled
 * client view of the same data, sorts, and filters; the caller then rebuilds the view.
 */
export function narrowedSearchView(s: DataGridStoreState, next: DataGridStoreState): number[] | null {
  const before = viewSearchOf(s);
  const after = viewSearchOf(next);
  if (!before || !after || after.options.wholeCell || before.options.wholeCell || before.options.matchCase !== after.options.matchCase) return null;
  if (!needleOf(after).includes(needleOf(before)) || !sameIds(before.columnIds, after.columnIds)) return null;
  // A pending, deferred, or stale row can sit where a rebuild would not put it.
  const settled = !s.viewStale && s.dataWrite.deferredRows?.size === 0 && s.dataWrite.staleRows.size === 0;
  if (!settled || s.groupLayout !== null || treeViewActive(s) || s.data !== next.data || s.columns !== next.columns || s.sortState !== next.sortState) return null;
  if (s.filterState !== next.filterState || s.filterJoin !== next.filterJoin) return null;
  // Only the list of `next`: the memo keeps one list per filters, and the sync baseline holds this one.
  const searchNode = viewFiltersOf(next).at(-1);
  if (!searchNode) return null;
  const test = makeFilterNodeTest(textAccessorFor(next.columns, next.data, next.cellTypes, next.dataWrite), searchNode);
  const shown = fullViewOf(s.viewIndex);
  const kept = shown.filter((row) => test(row));
  return windowView(kept.length === shown.length ? shown : kept, viewWindowOf(next), s.viewIndex);
}
