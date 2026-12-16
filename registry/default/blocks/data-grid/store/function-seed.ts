import type { StoreApi } from "zustand/vanilla";
import { isPromise, onPromiseRejection } from "./async-gate";
import { reportCallbackError } from "./write-ack";
import { warnDev } from "../is-dev";
import type { DataGridStoreState, InternalSyncProps } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A seed prop: a value, or a function that returns it once after mount. */
type Seed<T> = T | (() => T | null | undefined) | undefined;

/** A seed prop's value, or nothing for a function seed: the store starts empty and {@link applyFunctionSeeds} fills it after mount. */
export const plainSeed = <T>(seed: Seed<T>): T | undefined => (isSeedFunction(seed) ? undefined : seed);

// Array.isArray narrows a readonly array union to any[]
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

function isSeedFunction<T>(seed: Seed<T>): seed is () => T | null | undefined {
  return typeof seed === "function";
}

function readSeed<T>(name: string, seed: Seed<T>): T | null | undefined {
  if (!isSeedFunction(seed)) return undefined;
  try {
    const value = seed();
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
  if (isList(sorts)) actions.setSortState(sorts);
  const groupBy = init.groupBy === undefined ? readSeed("defaultGroupBy", init.defaultGroupBy) : undefined;
  if (isList(groupBy)) actions.setGroupBy(groupBy);
  const pivot = init.pivot === undefined ? readSeed("defaultPivot", init.defaultPivot) : undefined;
  if (pivot !== null && typeof pivot === "object") actions.setPivot(pivot);
  const expanded = init.expanded === undefined ? readSeed("defaultExpanded", init.defaultExpanded) : undefined;
  if (expanded !== null && typeof expanded === "object") actions.setExpanded(expanded);
  const detailExpanded = init.detailExpanded === undefined ? readSeed("defaultDetailExpanded", init.defaultDetailExpanded) : undefined;
  if (detailExpanded !== null && typeof detailExpanded === "object") actions.setDetailExpanded(detailExpanded);
  const filters = init.filterState === undefined ? readSeed("defaultFilterState", init.defaultFilterState) : undefined;
  if (isList(filters)) actions.setFilterState(filters);
  const filterJoin = init.filterJoin === undefined ? readSeed("defaultFilterJoin", init.defaultFilterJoin) : undefined;
  if (filterJoin === "or" || filterJoin === "and") actions.setFilterJoin(filterJoin);
  const search = init.searchText === undefined ? readSeed("defaultSearchText", init.defaultSearchText) : undefined;
  if (typeof search === "string") actions.setSearchText(search);
  const layout = init.columnLayout === undefined ? readSeed("defaultColumnLayout", init.defaultColumnLayout) : undefined;
  if (layout !== null && typeof layout === "object") actions.setColumnLayout(layout);
  const pageSize = init.pageSize === undefined ? readSeed("defaultPageSize", init.defaultPageSize) : undefined;
  if (typeof pageSize === "number") actions.setPageSize(pageSize);
  // After the filters and the page size, which both move the page back to 1.
  const page = init.page === undefined ? readSeed("defaultPage", init.defaultPage) : undefined;
  if (typeof page === "number") actions.setPage(page);
  const selection = init.selection === undefined ? readSeed("defaultSelection", init.defaultSelection) : undefined;
  if (selection !== null && typeof selection === "object") actions.setSelection(selection);
  const checkedIds = init.checkedRowIds === undefined ? readSeed("defaultCheckedRowIds", init.defaultCheckedRowIds) : undefined;
  if (isList(checkedIds)) actions.setCheckedRowIds(checkedIds);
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
