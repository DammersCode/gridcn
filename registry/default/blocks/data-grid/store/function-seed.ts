import type { StoreApi } from "zustand/vanilla";
import { isPromise, onPromiseRejection } from "./async-gate";
import { reportCallbackError } from "./write-ack";
import { warnDev } from "../is-dev";
import type { ExpandedState, PivotSpec } from "../group-types";
import type { FilterNode, SelectionState, SortSpec } from "../types";
import type { DataGridStoreState, InternalSyncProps } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A seed prop's value, or nothing for a function seed: the store starts empty and {@link applyFunctionSeeds} fills it after mount. */
export const plainSeed = <T>(seed: T | undefined): Exclude<T, () => unknown> | undefined => (typeof seed === "function" ? undefined : (seed as Exclude<T, () => unknown>));

function readSeed(name: string, seed: unknown): unknown {
  if (typeof seed !== "function") return undefined;
  try {
    const value = (seed as () => unknown)();
    if (!isPromise(value)) return value;
    if (process.env.NODE_ENV !== "production") warnDev(`${name} returned a promise, so the grid keeps its first state. Return the value directly; for a value that loads, mount the grid after it has loaded.`);
    onPromiseRejection(value, (error) => reportCallbackError(`${name} rejected, so the grid keeps its first state:`, error));
    return undefined;
  } catch (error) {
    reportCallbackError(`${name} threw, so the grid keeps its first state:`, error);
    return undefined;
  }
}

const seededStores = new WeakSet<object>();

/** Calls each function seed once per store on the client after mount and applies what it returns; a controlled prop wins as with a plain seed. */
export function applyFunctionSeeds(store: StoreApi<DataGridStoreState>, init: InternalSyncProps): void {
  if (seededStores.has(store)) return;
  seededStores.add(store);
  warnIgnoredSeeds(init);
  const { actions } = store.getState();
  const sorts = init.sortState === undefined ? readSeed("defaultSortState", init.defaultSortState) : undefined;
  if (Array.isArray(sorts)) actions.setSorts(sorts as SortSpec[]);
  const groupBy = init.groupBy === undefined ? readSeed("defaultGroupBy", init.defaultGroupBy) : undefined;
  if (Array.isArray(groupBy)) actions.setGroupBy(groupBy as string[]);
  const pivot = init.pivot === undefined ? readSeed("defaultPivot", init.defaultPivot) : undefined;
  if (pivot !== null && typeof pivot === "object") actions.setPivot(pivot as PivotSpec);
  const expanded = init.expanded === undefined ? readSeed("defaultExpanded", init.defaultExpanded) : undefined;
  if (expanded !== null && typeof expanded === "object") actions.setExpanded(expanded as ExpandedState);
  const detailExpanded = init.detailExpanded === undefined ? readSeed("defaultDetailExpanded", init.defaultDetailExpanded) : undefined;
  if (detailExpanded !== null && typeof detailExpanded === "object") actions.setDetailExpanded(detailExpanded as ExpandedState);
  const filters = init.filterState === undefined ? readSeed("defaultFilterState", init.defaultFilterState) : undefined;
  if (Array.isArray(filters)) actions.setFilters(filters as FilterNode[]);
  const filterJoin = init.filterJoin === undefined ? readSeed("defaultFilterJoin", init.defaultFilterJoin) : undefined;
  if (filterJoin === "or" || filterJoin === "and") actions.setFilterJoin(filterJoin);
  const search = init.searchText === undefined ? readSeed("defaultSearchText", init.defaultSearchText) : undefined;
  if (typeof search === "string") actions.setSearch(search);
  const layout = init.columnLayout === undefined ? readSeed("defaultColumnLayout", init.defaultColumnLayout) : undefined;
  if (layout !== null && typeof layout === "object") actions.setColumnLayout(layout);
  const pageSize = init.pageSize === undefined ? readSeed("defaultPageSize", init.defaultPageSize) : undefined;
  if (typeof pageSize === "number") actions.setPageSize(pageSize);
  // After the filters and the page size, which both move the page back to 1.
  const page = init.page === undefined ? readSeed("defaultPage", init.defaultPage) : undefined;
  if (typeof page === "number") actions.setPage(page);
  const selection = init.selection === undefined ? readSeed("defaultSelection", init.defaultSelection) : undefined;
  if (selection !== null && typeof selection === "object") actions.setSelection(selection as SelectionState);
  const checkedIds = init.checkedRowIds === undefined ? readSeed("defaultCheckedRowIds", init.defaultCheckedRowIds) : undefined;
  if (Array.isArray(checkedIds)) actions.setCheckedRowIds(checkedIds as string[]);
}

const CONTROLLED_SEEDS = [
  ["defaultSortState", "sortState"],
  ["defaultFilterState", "filterState"],
  ["defaultFilterJoin", "filterJoin"],
  ["defaultSearchText", "searchText"],
  ["defaultGroupBy", "groupBy"],
  ["defaultExpanded", "expanded"],
  ["defaultPivot", "pivot"],
  ["defaultDetailExpanded", "detailExpanded"],
] as const;

function warnIgnoredSeeds(init: InternalSyncProps): void {
  for (const [seed, controlled] of CONTROLLED_SEEDS) {
    if (init[seed] !== undefined && init[controlled] !== undefined) {
      if (process.env.NODE_ENV !== "production") warnDev(`${seed} is ignored because ${controlled} is controlled. Seed the owner of ${controlled} instead; for a server grid, pass defaultSpec to useDataGridServerRows.`);
    }
  }
}
