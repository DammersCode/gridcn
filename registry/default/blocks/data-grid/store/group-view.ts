import type { StoreApi } from "zustand/vanilla";
import { toSafeText } from "../cell-types/safe-text";
import { reportTextThrow } from "../cell-types/display-text";
import type { CellType, FilterNode, SortSpec } from "../types";
import type { GroupKey, ServerGroupLayout, ServerPivotLayout } from "../group-types";
import type { ServerAggregate } from "../server-spec";
import { buildViewIndex, type CellAccessor } from "../sort-filter/build-view-index";
import { buildGroupView, flattenGroupTree, type GroupAggregateSpec, type GroupBuildInput, type GroupedView } from "../sort-filter/build-group-view";
import { buildPivot, MAX_PIVOT_CELLS } from "../sort-filter/build-pivot";
import { createWarnOnce } from "../is-dev";
import type { AnyColumnDef, DataGridStoreState } from "./types";
import { expandedTest, type OpenTest } from "./group-state";
import { buildServerGroupView } from "./server-group-view";
import type { ServerTreeInput } from "./server-tree-view";
import type { TreeViewFeature } from "./tree-ops";
import { registerTreeView } from "./feature-slots";
import type { TreeInput } from "./tree-view-dispatch";
import { groupLayoutOfView, registerGroupLayout } from "./view-rows";
import { reportCallbackErrorOnce } from "./write-ack";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** What a grouped rebuild reads: the group columns, which groups are open, and where to warn. */
export type GroupingInput = {
  groupBy: readonly string[];
  /** Whether a group row or tree parent is open, from `expanded` and the rule of the grid. */
  isOpen: OpenTest;
  warn: (key: string, message: string) => void;
  /** Set under `groupMode="server"`: the view comes from the layout and no row is bucketed. */
  server?: { layout: ServerGroupLayout | null } | undefined;
  /** Set for a client pivot: the pivot column, its values, and the held set of the last build, whose `columns` a build with equal ids keeps. */
  pivot?: { columnId: string; values: readonly ServerAggregate[]; previous: ServerPivotLayout | undefined } | undefined;
  /** Set while `getParentId` builds a tree; `groupBy` is then empty. */
  tree?: TreeInput | undefined;
  /** Set while a server hook lays out a tree; `groupBy` is then empty and no row is bucketed. */
  serverTree?: ServerTreeInput | undefined;
  /** The tree feature that builds the view of `tree` or `serverTree`. */
  treeFeature?: TreeViewFeature | undefined;
};

type GroupingState = Pick<DataGridStoreState, "groupBy" | "expanded" | "expandedRule" | "totalRowCount" | "sortMode" | "dataWrite" | "groupMode" | "serverGroupLayout" | "pivotColumnIds" | "columns" | "groupLayout" | "getParentId" | "getRowId" | "filterState" | "filterMode" | "searchMode" | "searchText" | "tree"> & Partial<Pick<DataGridStoreState, "checkSubtree">>;

const warners = new WeakMap<object, (key: string, message: string) => void>();

export function warnGroupOnce(owner: object, key: string, message: string): void {
  warnerOf(owner)(key, message);
}

/** The once-per-key dev warner of a grid (`owner` is its `dataWrite`); one object per grid, so it also bounds reports. */
export function warnerOf(owner: object): (key: string, message: string) => void {
  let warn = warners.get(owner);
  if (!warn) {
    warn = createWarnOnce();
    warners.set(owner, warn);
  }
  return warn;
}

/** Reports the first throw of each column `aggregate` per `scope`, the warner of the grid. */
export function reducerErrorReporter(scope: object): (columnId: string, error: unknown) => void {
  return (columnId, error) => reportCallbackErrorOnce(scope, `reducer ${columnId}`, `the aggregate of column "${columnId}" threw, so its groups show null:`, error);
}

/** The mode of a grid: `"server"` when the prop says so, else when a server layout is given. */
export function groupModeOf(props: { groupMode?: "client" | "server" | undefined; groupLayout?: unknown }): "client" | "server" {
  return props.groupMode ?? (props.groupLayout === undefined ? "client" : "server");
}

/** The grouping a rebuild applies; `null` for a grid that does not group, and for a result the client cannot group (a window of a larger result, rows sorted by the server). */
export function groupingOf(s: GroupingState): GroupingInput | null {
  if (s.groupBy.length === 0) {
    if (process.env.NODE_ENV !== "production" && s.pivotColumnIds.length > 0) warnerOf(s.dataWrite)("pivot without groupBy", "pivot needs groupBy: the grid ignores the pivot until groupBy names a column");
    const treeFeature = s.tree;
    if (!s.getParentId || !treeFeature) return null;
    const grouping = treeFeature.treeGroupingOf(s, warnerOf(s.dataWrite));
    return grouping && { ...grouping, treeFeature };
  }
  if (process.env.NODE_ENV !== "production" && s.getParentId) warnerOf(s.dataWrite)("tree with groups", "getParentId and groupBy exclude each other: while groupBy is set the grid ignores getParentId. Pass getParentId for a tree, or groupBy for groups.");
  const warn = warnerOf(s.dataWrite);
  const isOpen = expandedTest(s.expanded, s.expandedRule);
  if (s.groupMode === "server") return { groupBy: s.groupBy, isOpen, warn, server: { layout: s.serverGroupLayout } };
  if (s.totalRowCount !== undefined || s.sortMode === "server") {
    if (process.env.NODE_ENV !== "production") warn("ungrouped window", "groupBy needs every row on the client: with totalRowCount or sortMode=\"server\" the grid shows the rows ungrouped");
    return null;
  }
  const pivot = clientPivotOf(s, warn);
  return pivot ? { groupBy: s.groupBy, isOpen, warn, pivot } : { groupBy: s.groupBy, isOpen, warn };
}

function clientPivotOf(s: GroupingState, warn: (key: string, message: string) => void): GroupingInput["pivot"] {
  const columnId = s.pivotColumnIds[0];
  if (columnId === undefined) return undefined;
  const column = s.columns.find((c) => c.id === columnId);
  if (!column || column.groupable === false || s.groupBy.includes(columnId)) {
    if (process.env.NODE_ENV !== "production") warn("pivot column", `pivot names the column ${JSON.stringify(columnId.slice(0, 64))}, which is unknown, not groupable, or a groupBy column, so the grid ignores the pivot`);
    return undefined;
  }
  const values = pivotValues(s.columns);
  if (process.env.NODE_ENV !== "production" && values.length === 0) {
    const functional = s.columns.filter((c) => typeof c.aggregate === "function").map((c) => JSON.stringify(c.id));
    warn("pivot values", `pivot has no values: a pivot cell needs a built-in aggregate such as "sum", and ${functional.length > 0 ? `${functional.join(", ")} use a function` : "no column sets aggregate"}`);
  }
  return { columnId, values, previous: s.groupLayout?.pivot };
}

/** The values of a client pivot: one per column with a built-in `aggregate`, in column order. A function reducer has no pivot cell. */
export function pivotValues(columns: readonly AnyColumnDef[]): ServerAggregate[] {
  const values: ServerAggregate[] = [];
  for (const column of columns) if (typeof column.aggregate === "string") values.push({ columnId: column.id, reducer: column.aggregate });
  return values;
}

/** The sorts that order rows inside groups: a sort on a group column orders that level instead. */
export function sortsBesideGroups(sorts: readonly SortSpec[], groupBy: readonly string[]): SortSpec[] {
  return sorts.filter((sort) => !groupBy.includes(sort.columnId));
}

export function aggregateSpecs(columns: readonly AnyColumnDef[]): GroupAggregateSpec[] {
  const specs: GroupAggregateSpec[] = [];
  for (const column of columns) if (column.aggregate !== undefined) specs.push({ columnId: column.id, reducer: column.aggregate });
  return specs;
}

function labelReader(columns: readonly AnyColumnDef[], cellTypes: Record<string, CellType> | undefined, accessor: CellAccessor): GroupBuildInput["labelOf"] {
  const byId = new Map(columns.map((column) => [column.id, column] as const));
  return (columnId: string, key: GroupKey, rowIndex: number) => {
    const column = byId.get(columnId);
    const cellType = column?.type ? cellTypes?.[column.type] : undefined;
    const format = cellType?.toDisplayText ?? cellType?.toText;
    if (!format) return toSafeText(key);
    try {
      return toSafeText(format(accessor.getValue?.(rowIndex, columnId), column?.options));
    } catch (error) {
      reportTextThrow(format, error);
      return toSafeText(key);
    }
  };
}

/** The inputs of {@link buildGroupView} for the reducers and the reader of a grid's columns. */
export function groupBuildInput(
  data: readonly unknown[],
  columns: readonly AnyColumnDef[],
  accessor: CellAccessor,
  cellTypes: Record<string, CellType> | undefined,
  grouping: GroupingInput,
  sortState: readonly SortSpec[],
  leaves: readonly number[],
): GroupBuildInput {
  const directions = new Map<string, "asc" | "desc">();
  for (const sort of sortState) if ((grouping.groupBy.includes(sort.columnId) || sort.columnId === grouping.pivot?.columnId) && !directions.has(sort.columnId)) directions.set(sort.columnId, sort.direction);
  return {
    leaves,
    accessor,
    groupBy: grouping.groupBy,
    directions,
    aggregates: aggregateSpecs(columns),
    rowAt: (rowIndex) => data[rowIndex],
    labelOf: labelReader(columns, cellTypes, accessor),
    onReducerError: reducerErrorReporter(grouping.warn),
  };
}

type GroupedViewArgs = {
  data: readonly unknown[];
  columns: readonly AnyColumnDef[];
  accessor: CellAccessor;
  sortState: readonly SortSpec[];
  filterState: readonly FilterNode[];
  cellTypes?: Record<string, CellType> | undefined;
  grouping: GroupingInput;
};

/** The full view of a grouped or tree grid with its hierarchy registered; `null` leaves the rows flat. */
export function computeGroupedView(args: GroupedViewArgs): number[] | null {
  const { grouping } = args;
  const { treeFeature } = grouping;
  if (treeFeature && grouping.tree) return registerTreeView(treeFeature.computeTreeView(args.data, args.accessor, args.sortState, args.filterState, grouping.isOpen, grouping.tree), treeFeature);
  if (treeFeature && grouping.serverTree) return registerTreeView(treeFeature.computeServerTreeView(args.data, grouping.serverTree), treeFeature);
  const grouped = groupedViewOf(args);
  if (grouped) registerGroupLayout(grouped.viewIndex, grouped.layout);
  return grouped?.viewIndex ?? null;
}

/**
 * The grouped view of `data`: the leaf order of the filters and the sorts beside the group columns, bucketed by `grouping`.
 * `null` when a row is unloaded (a lazy source), which leaves the grid ungrouped.
 */
function groupedViewOf(args: GroupedViewArgs): GroupedView | null {
  const { data, columns, accessor, sortState, filterState, cellTypes, grouping } = args;
  if (grouping.server) return serverGroupedView(data.length, grouping);
  if (grouping.pivot) return pivotGroupedView(args, grouping.pivot);
  const leaves = buildViewIndex(data.length, accessor, { sorts: sortsBesideGroups(sortState, grouping.groupBy), filters: filterState });
  const grouped = buildGroupView(groupBuildInput(data, columns, accessor, cellTypes, grouping, sortState, leaves), grouping.isOpen);
  if (process.env.NODE_ENV !== "production" && !grouped) grouping.warn("ungrouped holes", "groupBy needs loaded rows: while rows are unloaded (a lazy source) the grid shows them ungrouped");
  return grouped;
}

// The rows of a pivot never show, so their order is the data order: no sort reorders the sums.
function pivotGroupedView(args: GroupedViewArgs, pivot: NonNullable<GroupingInput["pivot"]>): GroupedView | null {
  const { data, columns, accessor, sortState, filterState, cellTypes, grouping } = args;
  const leaves = buildViewIndex(data.length, accessor, { sorts: [], filters: filterState });
  const input = groupBuildInput(data, columns, accessor, cellTypes, grouping, sortState, leaves);
  const built = buildPivot({ ...input, aggregates: [], pivotColumnId: pivot.columnId, values: pivot.values, previous: pivot.previous });
  if (!built) {
    if (process.env.NODE_ENV !== "production") grouping.warn("ungrouped holes", "groupBy needs loaded rows: while rows are unloaded (a lazy source) the grid shows them ungrouped");
    return null;
  }
  if ("tooLarge" in built) {
    if (process.env.NODE_ENV !== "production") grouping.warn("pivot too large", `the pivot holds more than ${MAX_PIVOT_CELLS.toLocaleString("en-US")} cells (group rows times generated columns), so the grid shows the rows ungrouped; filter the rows, or pivot or group by a column with fewer keys`);
    return null;
  }
  return flattenGroupTree(built.tree, grouping.isOpen);
}

function serverGroupedView(dataLength: number, grouping: GroupingInput): GroupedView | null {
  const layout = grouping.server?.layout;
  if (!layout) {
    if (process.env.NODE_ENV !== "production") grouping.warn("server layout", 'groupMode="server" needs a groupLayout prop: the grid shows the rows ungrouped. useDataGridServerRows passes it through gridProps');
    return null;
  }
  const result = buildServerGroupView(layout, dataLength, grouping.groupBy);
  if (process.env.NODE_ENV !== "production" && "invalid" in result) grouping.warn("server layout invalid", `the groupLayout prop is invalid (${result.invalid}), so the grid shows the rows ungrouped`);
  return "view" in result ? result.view : null;
}

/** The held set the pivot view shows: the server layout's under `groupMode="server"`, else the client build's. */
export function heldSetOf(s: Pick<DataGridStoreState, "groupMode" | "serverGroupLayout" | "groupLayout">): ServerPivotLayout | undefined {
  return s.groupMode === "server" ? s.serverGroupLayout?.pivot : s.groupLayout?.pivot;
}

type SetState = StoreApi<DataGridStoreState>["setState"];
type Derive = (s: DataGridStoreState, patch: Partial<DataGridStoreState>) => Partial<DataGridStoreState>;

/** Fills `groupLayout` from the view a patch writes, so `viewIndex` and the group rows land in one write. */
export const withGroupLayout: Derive = (s, patch) =>
  patch.viewIndex !== undefined && patch.viewIndex !== s.viewIndex && !("groupLayout" in patch) ? { ...patch, groupLayout: groupLayoutOfView(patch.viewIndex) } : patch;

/** zustand's `setState` merge onto the live state, with `derive` applied to each patch, by spread: zustand's Object.assign leaves the 100-key state in slow dictionary mode (a drag step: 15.0 us, here 0.4 us). */
export function spreadSet(set: SetState, get: () => DataGridStoreState, derive: Derive = (_, patch) => patch): SetState {
  return ((partial: Partial<DataGridStoreState> | ((state: DataGridStoreState) => Partial<DataGridStoreState>), replace?: boolean) => // zustand's SetState overloads cannot be expressed by this single closure
    set(
      replace ? (partial as DataGridStoreState) : (s) => { // replace makes the partial a full state
        const patch = typeof partial === "function" ? partial(s) : partial;
        if (patch === s) return s;
        const derived = derive(s, patch);
        return { ...get(), ...derived };
      },
      true,
    )) as SetState;
}
