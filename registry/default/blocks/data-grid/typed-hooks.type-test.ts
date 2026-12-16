import { createDataGridHooks, useDataGridFilterState, useDataGridSortState, useDataGridStoreProps, useDataGridViewIndex, type ApplyCellUpdatesOptions, type ColumnDef, type DataChange, type DataGridActions, type FilterNode, type GridValidationErrorEvent, type SearchMatch, type SortSpec } from "./data-grid";
import { useDataGridSearchMatches } from "./data-grid-sdk";

type Order = { id: string; total: number };

export const { useDataGridApi, useDataGridRow, useDataGridVisibleColumns, useDataGridAllColumns, useDataGridSelector } = createDataGridHooks<Order>();

export function useTypedReads() {
  const row = useDataGridRow(0);
  const total: number | undefined = row?.total;
  // @ts-expect-error -- the row type comes from the factory
  const missing: unknown = row?.name;
  const columns = useDataGridVisibleColumns();
  const all = useDataGridAllColumns();
  const ids = useDataGridSelector((state) => state.data.map((order) => order.id));
  const idList: string[] = ids;
  const api = useDataGridApi();
  const first: Order | undefined = api.getRowAt(0);
  const byId: Order | undefined = api.getRow("o-1");
  // @ts-expect-error getRow takes a row id, not a view index
  api.getRow(0);
  return { total, missing, columns, all, idList, first, byId };
}
const typedHooks = createDataGridHooks<Order>();

export function useTypedWrites(other: DataChange<{ id: string; label: string }>) {
  const actions = typedHooks.useDataGridActions();
  const api = useDataGridApi();
  const order: Order = { id: "o-2", total: 3 };
  actions.replaceRowId("o-1", order);
  api.actions.commitChange({ source: "app", ops: [{ type: "insert", rowId: "o-2", row: order, index: 0 }] });
  api.actions.applyCellUpdates([], "edit", undefined, undefined, [order]);
  // @ts-expect-error -- the row of an id swap has the grid's row type
  actions.replaceRowId("o-1", { id: "o-2" });
  // @ts-expect-error -- a change of another row type does not commit
  api.actions.commitChange(other);
  // @ts-expect-error -- appended rows have the grid's row type
  api.actions.applyCellUpdates([], "edit", undefined, undefined, [{ id: "o-3" }]);
  const options: ApplyCellUpdatesOptions<Order> = { source: "paste", appended: [order] };
  api.actions.applyCellUpdates([], options);
  const otherRows = [{ id: "o-3" }];
  // @ts-expect-error -- appended rows of the options form have the grid's row type
  api.actions.applyCellUpdates([], { source: "paste", appended: otherRows });
  // @ts-expect-error -- the typed view hides the store's internal actions
  const internal: unknown = actions._commitChange;
  const erased: DataGridActions = actions;
  return { erased, internal };
}

export function useStoreOwnerWrites(orders: Order[], columns: ColumnDef<Order>[], other: DataChange<{ id: string; label: string }>) {
  const { actions } = useDataGridStoreProps({ data: orders, columns, getRowId: (order) => order.id });
  actions.replaceRowId("o-1", { id: "o-2", total: 3 });
  // @ts-expect-error -- the store owner's actions keep the row type
  actions.replaceRowId("o-1", { nope: 1 });
  // @ts-expect-error -- a change of another row type does not commit
  actions.commitChange(other);
  // @ts-expect-error -- appended rows of the options form have the grid's row type
  actions.applyCellUpdates([], { source: "paste", appended: [{ nope: 1 }] });
  const erased: DataGridActions = actions;
  return erased;
}

export function usePublicStateOnly() {
  const sortState = useDataGridSelector((state) => state.sortState);
  const internalKeys = useDataGridSelector((state) => {
    // @ts-expect-error -- engine-internal fields are not part of the selector state
    const dataWrite: unknown = state.dataWrite;
    // @ts-expect-error -- engine-internal fields are not part of the selector state
    const pointer: unknown = state.selectionPointer;
    return [dataWrite, pointer];
  });
  return { sortState, internalKeys };
}

export function useReadonlyStateArrays() {
  const api = useDataGridApi();
  const state = api.store.getState();
  // @ts-expect-error -- the view index is read-only
  const viewIndex: number[] = state.viewIndex;
  // @ts-expect-error -- the sort state is read-only
  const sortState: SortSpec[] = state.sortState;
  // @ts-expect-error -- the filter state is read-only
  const filterState: FilterNode[] = state.filterState;
  // @ts-expect-error -- the search matches are read-only
  state.searchMatches.length = 0;
  // @ts-expect-error -- the column order is read-only
  const columnOrder: string[] | null = state.columnOrder;
  const selected = useDataGridSelector((s) => {
    // @ts-expect-error -- selector state arrays are read-only
    const view: number[] = s.viewIndex;
    return view;
  });
  // @ts-expect-error -- the hook returns the read-only sort state
  const sorts: SortSpec[] = useDataGridSortState();
  // @ts-expect-error -- the hook returns the read-only filter state
  const filters: FilterNode[] = useDataGridFilterState();
  // @ts-expect-error -- the hook returns the read-only search matches
  const matches: SearchMatch[] = useDataGridSearchMatches();
  return { viewIndex, sortState, filterState, columnOrder, selected, sorts, filters, matches };
}

export function useReadonlyViewIndex() {
  const viewIndex: readonly number[] = useDataGridViewIndex();
  // @ts-expect-error -- the view index is read-only
  const mutable: number[] = useDataGridViewIndex();
  return { viewIndex, mutable };
}

export const validationSourceOf = (source: DataChange<unknown>["source"]): GridValidationErrorEvent["source"] => source;
