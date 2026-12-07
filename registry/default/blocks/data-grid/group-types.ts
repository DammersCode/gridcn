import type { ServerAggregate } from "./server-spec";
import type { PivotView } from "./store/pivot-view";
import type { ReadonlyRow } from "./types";

/** The stored value a row group shares; `null` is the empty group (`null`, `undefined`, `""`, and an empty array). */
export type GroupKey = string | number | boolean | null;

/** One step of a group path: the group column and the key at that level. */
export type GroupPathSegment = { columnId: string; key: GroupKey };

/**
 * Which groups or tree parents are open: `mode` sets the default and `ids` names the ones that differ from it. `"depth"` opens the
 * levels up to `depth` (1 is the top level), `"rule"` asks `isExpandedByDefault`. `{ mode: "collapsed", ids: [] }` shows only the top level.
 */
export type ExpandedState = { mode: "collapsed" | "expanded" | "rule"; ids: readonly string[] } | { mode: "depth"; depth: number; ids: readonly string[] };

/** The argument of `isExpandedByDefault`: a group row or a tree parent, with its 1-based level. `row` is `undefined` for a group row. */
export type ExpandedRuleCtx<TData = unknown> = { rowId: string; row: ReadonlyRow<TData> | undefined; level: number };

/** Whether a group row or tree parent opens by default under `mode: "rule"`; only `true` opens it. */
export type ExpandedRule<TData = unknown> = (ctx: ExpandedRuleCtx<TData>) => boolean;

/** The view row that heads a row group. It holds no data. */
export type GroupNode = {
  readonly id: string;
  /** 0 for the outermost level. */
  readonly depth: number;
  readonly columnId: string;
  readonly key: GroupKey;
  /** The cell type's display text of the key; empty for the empty group. */
  readonly label: string;
  /** Rows of the group, all levels below it counted. */
  readonly count: number;
  /** Direct children: groups of the next level, or rows in the innermost group. */
  readonly childCount: number;
  /** One value per `aggregate` column; `null` when no value counted. */
  readonly aggregates: Readonly<Record<string, unknown>>;
  /** Under pivot: the slot's pivot cells, in held order; `NaN` when no value counted. */
  readonly pivotCells?: Float64Array | undefined;
  /** A server group whose rows load or failed to load. */
  readonly status?: "loading" | "failed" | undefined;
};

type ReduceFn<TData> = { reduce(values: readonly unknown[], rows: readonly TData[]): unknown }["reduce"];

/**
 * What `ColumnDef.aggregate` and the pinned-rows add-on reduce a column with. `count` counts values other than `null`, `undefined`, `""`, and an empty array.
 * `sum`, `avg`, `min`, and `max` read finite numbers and skip the rest; `min` and `max` also read a `Date` or ISO date text and give the earliest or latest value as it was. A reducer with no counted value gives `null` (`count` gives `0`).
 * A function receives every value and its rows, empty values included, and runs on the client only.
 */
export type AggregateReducer<TData = unknown> = "sum" | "avg" | "min" | "max" | "count" | ReduceFn<TData>;

/** One reducer per column id. */
export type AggregateSpecs<TData = unknown> = Record<string, AggregateReducer<TData>>;

/**
 * The group rows of a grouped view. A `viewIndex` entry below 0 names `rows[-entry - 1]`.
 * `state.groupLayout` is `null` when the grid is not grouped.
 */
export type GroupLayout = {
  readonly rows: readonly GroupNode[];
  /** Rows of the whole result, collapsed groups included. */
  readonly leafCount: number;
  /** @internal The client buckets; a server layout has none. */
  readonly tree?: unknown;
  /** @internal The held set of a client pivot; a server layout keeps its own in `ServerGroupLayout.pivot`. */
  readonly pivot?: ServerPivotLayout | undefined;
};

/** One group row of a {@link ServerGroupLayout}: where it sits in `data`, the group it heads, and what the server said about it. */
export type ServerGroupSlot = {
  /** The row of `data` that stands for the group row. Strictly increasing across `rows`. */
  viewRow: number;
  /** From the outermost level to this group: one segment per level, following `groupBy`. */
  path: readonly GroupPathSegment[];
  label?: string | undefined;
  count: number;
  childCount: number;
  aggregates?: Readonly<Record<string, unknown>> | undefined;
  /** Under pivot: one pivot cell per held column, in held order; `NaN` when no value counted. */
  pivotCells?: Float64Array | undefined;
  status?: "loading" | "failed" | undefined;
};

/** One generated column of a pivot answer: one key per pivot column, and the index of its value in `spec.aggregates`. */
export type PivotColumnDescriptor = { readonly path: readonly GroupKey[]; readonly valueIndex: number };

/** The held set of a server pivot. Its `columns` keep one identity while the generated ids stay equal; a new `omitted` makes a new object over the same `columns`. */
export type ServerPivotLayout = {
  /** The pivot column. */
  readonly columnId: string;
  /** The values: `spec.aggregates` of the request. */
  readonly values: readonly ServerAggregate[];
  /** The held columns, key-major, at most 200. */
  readonly columns: readonly PivotColumnDescriptor[];
  /** Generated columns the server or the grid cut. */
  readonly omitted: number;
};

/**
 * The rows of a server tree: entry `k` of every array describes row `k` of `data`. Only the server hook builds it.
 * `level` and `posInSet` count from 1. `expandable` and `expanded` are 0 or 1. `parentViewRow` is -1 for a root.
 */
export type ServerTreeLayout = {
  readonly level: Int32Array;
  readonly posInSet: Int32Array;
  readonly setSize: Int32Array;
  readonly expandable: Uint8Array;
  readonly expanded: Uint8Array;
  readonly parentViewRow: Int32Array;
  /** The children of a parent row as the server counts them; -1 while only `hasChildren: true` is known. */
  readonly childCount: Int32Array;
  /** The child list of a parent row while it loads or after it failed. */
  readonly status: readonly ("loading" | "failed" | undefined)[];
  /** A number that changes with every failure of a parent's child list, so a second failure after a retry announces again; 0 for none. */
  readonly failure?: Int32Array | undefined;
  /** Asks again for the failed child list of the open parent `rowId`; its toggle calls it instead of closing the parent. */
  readonly retry?: ((rowId: string) => void) | undefined;
};

/**
 * The group rows of a server grid, in view order. `data` holds one entry per view row, a placeholder at each group row.
 * Only the server hook builds it; the core derives the group ids from the paths.
 */
export type ServerGroupLayout = {
  readonly rows: readonly ServerGroupSlot[];
  /** Rows of the whole result, collapsed groups included. */
  readonly leafCount: number;
  /** The held set. Present under pivot. */
  readonly pivot?: ServerPivotLayout | undefined;
  /** The tree rows. Present for a server tree: `groupBy` is empty, `getParentId` is set, and `rows` is empty. */
  readonly tree?: ServerTreeLayout | undefined;
  /** `false` while the source cannot send `spec.pivot` (no aggregates, more than 4 `groupBy` levels); the header menu then hides "Pivot by". */
  readonly pivotable?: false | undefined;
};

/** A pivot: the pivot column, the one entry of `columnIds`. */
export type PivotSpec = { readonly columnIds: readonly string[] };

/** What `renderGroupLabel` receives for a group row. */
export type GroupLabelCtx = {
  groupId: string;
  columnId: string;
  key: GroupKey;
  label: string;
  count: number;
  depth: number;
  expanded: boolean;
};

/** What the grouping actions return: `ok`, or the reason nothing changed. */
export type GroupActionResult = { ok: true } | { ok: false; reason: "server-groups" };

/** The grouping state of the store. */
export type GroupStoreState = {
  /** The group columns on screen. A server layout keeps the old ones until the layout for the requested ones lands. */
  groupBy: readonly string[];
  /** @internal Under a controlled server layout: the group columns a gesture emitted that the `groupBy` prop has not brought yet, else `null`. Read it through `requestedGroupByOf`. */
  requestedGroupBy: readonly string[] | null;
  expanded: ExpandedState;
  /** @internal The `isExpandedByDefault` of the latest render behind one function per grid, isolated: it never changes, so a new rule never rebuilds the view. */
  expandedRule: ExpandedRule;
  groupLayout: GroupLayout | null;
  /** `"server"` shows the group rows of `serverGroupLayout` and never buckets rows. */
  groupMode: "client" | "server";
  /** The `groupLayout` prop as given; `groupLayout` above is the layout the core derived from it. */
  serverGroupLayout: ServerGroupLayout | null;
  /** Under pivot: the generated columns of the held set (`serverGroupLayout.pivot`, or `groupLayout.pivot` of a client pivot); `null` otherwise. */
  pivot: PivotView | null;
  /** Whether a grouping prop was given: the menus and keys show only then. */
  groupingEnabled: boolean;
  groupByControlled: boolean;
  expandedControlled: boolean;
  /** The pivot column as given (at most 1 id); a rebuild checks it against the live columns and ignores it without `groupBy`. */
  pivotColumnIds: readonly string[];
  pivotControlled: boolean;
};
