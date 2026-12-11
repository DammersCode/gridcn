import { treeViewActive } from "./group-patch";
import type { DataGridStoreState } from "./types";
import { viewSearchOf } from "./view-filters";

type ViewInputs = Pick<
  DataGridStoreState,
  | "data" | "columns" | "cellTypes" | "sortMode" | "sortState" | "filterMode" | "filterState" | "filterJoin" | "sortLocale"
  | "searchMode" | "searchText" | "searchOptions" | "hiddenColumns" | "groupBy" | "pivotColumnIds" | "groupLayout" | "viewIndex"
>;

type Entry = { inputs: ViewInputs; needle: string; matchCase: boolean; wholeCell: boolean; byWord: boolean; ignoreDiacritics: boolean; columnIds: readonly string[]; view: number[] };

/** Most searched views a grid keeps. */
export const MAX_CACHED_VIEWS = 6;
/** Most rows the kept views hold together. */
export const MAX_CACHED_VIEW_ROWS = 3_000_000;

const caches = new WeakMap<object, Entry[]>();

export const needleOf = (text: string, matchCase: boolean): string => (matchCase ? text.trim() : text.trim().toLowerCase());

export const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/** A plain client view: not server-filtered or server-sorted, grouped, pivoted, or a tree, so the view is a function of the inputs alone. */
const isPlainView = (s: ViewInputs): boolean => s.filterMode !== "server" && s.sortMode !== "server" && s.groupLayout === null && s.groupBy.length === 0 && !treeViewActive(s);

/** A plain client view of `s` that no pending, deferred, or stale row has left out of place. */
export function isSettledPlainView(s: ViewInputs & Pick<DataGridStoreState, "viewStale" | "dataWrite">): boolean {
  return !s.viewStale && s.dataWrite.deferredRows?.size === 0 && s.dataWrite.staleRows.size === 0 && isPlainView(s);
}

function entryOf(s: ViewInputs, view: number[]): Entry {
  const search = viewSearchOf(s);
  return { inputs: s, needle: search ? needleOf(search.text, search.options.matchCase === true) : "", matchCase: search?.options.matchCase === true, wholeCell: search?.options.wholeCell === true, byWord: search?.options.byWord !== false, ignoreDiacritics: s.searchOptions.ignoreDiacritics, columnIds: search?.columnIds ?? [], view };
}

function sameView(a: Entry, b: Entry): boolean {
  const x = a.inputs;
  const y = b.inputs;
  return a.needle === b.needle && a.matchCase === b.matchCase && a.wholeCell === b.wholeCell && a.byWord === b.byWord && a.ignoreDiacritics === b.ignoreDiacritics && sameIds(a.columnIds, b.columnIds)
    && x.data === y.data && x.columns === y.columns && x.cellTypes === y.cellTypes && x.sortMode === y.sortMode && x.sortState === y.sortState
    && x.filterMode === y.filterMode && x.filterState === y.filterState && x.filterJoin === y.filterJoin && x.sortLocale === y.sortLocale;
}

/** Keeps the whole view `view` that `s` shows, newest first, within the caps; a view of other data leaves. */
export function rememberSearchView(scope: object, s: ViewInputs, view: number[]): void {
  if (!isPlainView(s)) return;
  const entry = entryOf(s, view);
  const kept = (caches.get(scope) ?? []).filter((other) => other.inputs.data === s.data && !sameView(other, entry));
  kept.unshift(entry);
  let rows = kept.reduce((sum, other) => sum + other.view.length, 0);
  while (kept.length > 1 && (kept.length > MAX_CACHED_VIEWS || rows > MAX_CACHED_VIEW_ROWS)) rows -= kept.pop()?.view.length ?? 0;
  caches.set(scope, kept);
}

/** The whole view a rebuild gives for `s`, when one was kept for the same data, sorts, filters, and search. */
export function recallSearchView(scope: object, s: ViewInputs): number[] | null {
  const kept = caches.get(scope);
  if (!kept || !isPlainView(s)) return null;
  const wanted = entryOf(s, []);
  const at = kept.findIndex((entry) => sameView(entry, wanted));
  const [found] = at < 0 ? [] : kept.splice(at, 1);
  if (!found) return null;
  kept.unshift(found);
  return found.view;
}

/** Drops the kept views of `scope`, when its grid unmounts. */
export function releaseSearchViews(scope: object): void {
  caches.delete(scope);
}

/** How many views `scope` keeps; for tests. */
export const searchViewCount = (scope: object): number => caches.get(scope)?.length ?? 0;

