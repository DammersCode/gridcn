import type { ExpandedRule, ExpandedState, GroupLayout, GroupNode } from "../group-types";
import type { AnyColumnDef } from "./types";
import { expandedTest, laidRuleOf, type OpenTest } from "./group-state";
import type { ViewShape } from "./view-shape";
import { dataIndexAt, groupIndexAt, groupLayoutOfView, viewRowOfGroupId } from "./view-rows";
import { at as itemAt } from "../lib/typed";

/** Where a view row sits in the tree of a grouped view: `level` and `posInSet` count from 1, like `aria-level` and `aria-posinset`. */
export type GroupPosition = { level: number; posInSet: number; setSize: number };

/** What a group row renders from. `expandable` is false for an innermost pivot row, which never opens and reports `expanded: false`. */
export type GroupRowMeta = GroupPosition & { node: GroupNode; expanded: boolean; expandable: boolean };

/** Whether a group row can open: always without pivot, and only above the innermost `groupBy` level under pivot. */
export function groupRowExpandable(s: { pivot?: object | null | undefined; groupBy?: readonly string[] | undefined }, node: GroupNode): boolean {
  return !s.pivot || node.depth < (s.groupBy?.length ?? 0) - 1;
}

/** How many visible columns the label covers: up to the first `aggregate` column, at least one. */
export function groupLabelSpan(columns: readonly Pick<AnyColumnDef, "aggregate">[]): number {
  const firstAggregate = columns.findIndex((column) => column.aggregate !== undefined);
  return Math.max(1, firstAggregate === -1 ? columns.length : firstAggregate);
}

type StepState = { viewIndex: ArrayLike<number>; visibleColumns: readonly Pick<AnyColumnDef, "aggregate" | "selectable">[] };

/** The label span of the group row at `viewRow`; 0 for any other row. */
function labelSpanAt(s: StepState, viewRow: number): number {
  return groupIndexAt(s.viewIndex, viewRow) === undefined ? 0 : Math.min(groupLabelSpan(s.visibleColumns), s.visibleColumns.length);
}

/** Whether the cursor, ranges, and cell writes may reach the column: `selectable` is not `false`. */
export const isColumnSelectable = (column: Pick<AnyColumnDef, "selectable">): boolean => column.selectable !== false;

/** The selectable column nearest `target`, searched away from `from` first, then back toward it; -1 when no column is selectable. */
export function selectableColumnNear(columns: readonly Pick<AnyColumnDef, "selectable">[], target: number, from: number): number {
  const dir = target < from ? -1 : 1;
  for (let col = target; col >= 0 && col < columns.length; col += dir) if (isColumnSelectable(itemAt(columns, col))) return col;
  for (let col = target - dir; col >= 0 && col < columns.length; col -= dir) if (isColumnSelectable(itemAt(columns, col))) return col;
  return -1;
}

/** The column a horizontal step of `dx` from `col` lands on: the label of a group row is one stop over the columns `[0, span)`. */
export function stepColumn(s: StepState, viewRow: number, col: number, dx: number): number {
  const maxCol = Math.max(0, s.visibleColumns.length - 1);
  const next = Math.max(0, Math.min(maxCol, col + dx));
  const span = dx === 0 ? 0 : labelSpanAt(s, viewRow);
  if (col < span) return dx > 0 && span <= maxCol ? skipUnselectable(s, span, col) : col;
  return next < span ? 0 : skipUnselectable(s, next, col);
}

/** `next`, or past it the next selectable column away from `col`; `col` when none is left that way. */
function skipUnselectable(s: StepState, next: number, col: number): number {
  if (next === col || isColumnSelectable(itemAt(s.visibleColumns, next))) return next;
  const dir = next < col ? -1 : 1;
  for (let c = next + dir; c >= 0 && c < s.visibleColumns.length; c += dir) if (isColumnSelectable(itemAt(s.visibleColumns, c))) return c;
  return col;
}

/** {@link stepColumn} for a range edge: a step that stays inside the label reaches the label's far end, so a range edge always moves. */
export function stepRangeEdge(s: StepState, viewRow: number, col: number, dx: number): number {
  const step = stepColumn(s, viewRow, col, dx);
  if (step !== col || dx === 0) return step;
  const edge = dx < 0 ? 0 : Math.max(0, s.visibleColumns.length - 1);
  const selectable = selectableColumnNear(s.visibleColumns, edge, col);
  return selectable === -1 ? col : selectable;
}

/** Per view row: the group index of its parent (-1 at the top level) and its position among the parent's children. */
type GroupIndex = { expanded: ExpandedState | undefined; parent: Int32Array; posInSet: Int32Array; topLevel: number };
type PositionState = { viewIndex: ArrayLike<number>; groupLayout: GroupLayout | null; expanded?: ExpandedState | undefined; expandedRule?: ExpandedRule | undefined; pivot?: object | null | undefined; groupBy?: readonly string[] | undefined };

const indexByView = new WeakMap<object, GroupIndex>();
const openByRule = new WeakMap<object, WeakMap<ExpandedState, OpenTest>>();
const noRule = {};

// Keyed by rule too: two grids can share one expanded object, such as the empty rule state.
function openTest(expanded: ExpandedState, rule: ExpandedRule | undefined): OpenTest {
  let byExpanded = openByRule.get(rule ?? noRule);
  if (!byExpanded) openByRule.set(rule ?? noRule, (byExpanded = new WeakMap()));
  let isOpen = byExpanded.get(expanded);
  if (!isOpen) {
    isOpen = expandedTest(expanded, rule);
    byExpanded.set(expanded, isOpen);
  }
  return isOpen;
}

// A server layout is sparse: an unloaded row is no group row, so an open group's children are its next `childCount` view rows.
function buildIndex(s: PositionState, layout: GroupLayout): GroupIndex {
  const view = s.viewIndex;
  const rows = layout.rows;
  const isOpen = s.expanded ? openTest(s.expanded, laidRuleOf(s.expandedRule)) : () => false;
  const parent = new Int32Array(view.length);
  const posInSet = new Int32Array(view.length);
  const frames: { group: number; left: number; count: number }[] = [];
  let topLevel = 0;
  for (let viewRow = 0; viewRow < view.length; viewRow++) {
    const entry = itemAt(view, viewRow);
    const node: GroupNode | undefined = entry < 0 ? rows[-entry - 1] : undefined;
    for (let top = frames.at(-1); top !== undefined && (top.left === 0 || (node !== undefined && node.depth < frames.length)); top = frames.at(-1)) frames.pop();
    const frame = frames.at(-1);
    if (frame) {
      frame.left--;
      parent[viewRow] = frame.group;
      posInSet[viewRow] = ++frame.count;
    } else {
      parent[viewRow] = -1;
      posInSet[viewRow] = ++topLevel;
    }
    const next = view[viewRow + 1];
    const deeper = next !== undefined && next < 0 && node !== undefined && itemAt(rows, -next - 1).depth > node.depth;
    if (node && node.childCount > 0 && (deeper || (isOpen(node.id, node.depth + 1) && groupRowExpandable(s, node)))) frames.push({ group: -entry - 1, left: node.childCount, count: 0 });
  }
  return { expanded: s.expanded, parent, posInSet, topLevel };
}

function indexOfView(s: PositionState, layout: GroupLayout): GroupIndex {
  let index = indexByView.get(s.viewIndex);
  if (!index || index.expanded !== s.expanded) {
    index = buildIndex(s, layout);
    indexByView.set(s.viewIndex, index);
  }
  return index;
}

/** Level, position, and set size of a view row of a grouped view; `null` when the grid does not group or the row is missing. */
export function groupPositionAt(s: PositionState, viewRow: number): GroupPosition | null {
  const layout = s.groupLayout;
  if (!layout) return null;
  const at = groupIndexAt(s.viewIndex, viewRow);
  if (at === undefined && dataIndexAt(s, viewRow) === undefined) return null;
  const index = indexOfView(s, layout);
  const parent = itemAt(index.parent, viewRow);
  const owner = parent < 0 ? undefined : itemAt(layout.rows, parent);
  const level = at !== undefined ? itemAt(layout.rows, at).depth + 1 : owner ? owner.depth + 2 : 1;
  return { level, posInSet: itemAt(index.posInSet, viewRow), setSize: owner ? owner.childCount : index.topLevel };
}

/** The group row at `viewRow` with its position and open state; `null` for a data row, a hole, or a grid that does not group. */
export function groupRowMetaAt(
  s: { viewIndex: ArrayLike<number>; groupLayout: GroupLayout | null; expanded: ExpandedState; expandedRule?: ExpandedRule | undefined; pivot?: object | null | undefined; groupBy?: readonly string[] | undefined },
  viewRow: number,
): GroupRowMeta | null {
  const at = groupIndexAt(s.viewIndex, viewRow);
  if (!s.groupLayout || at === undefined) return null;
  const node = s.groupLayout.rows[at];
  const position = groupPositionAt(s, viewRow);
  if (!node || !position) return null;
  const expandable = groupRowExpandable(s, node);
  return { ...position, node, expanded: expandable && openTest(s.expanded, laidRuleOf(s.expandedRule))(node.id, node.depth + 1), expandable };
}


const startsByView = new WeakMap<readonly number[], number[]>();

/** Where each top-level group row sits in the full grouped `view`; `null` for a view that holds no group rows. */
function topGroupStarts(view: readonly number[]): readonly number[] | null {
  const layout = groupLayoutOfView(view);
  if (!layout) return null;
  let starts = startsByView.get(view);
  if (!starts) {
    starts = [];
    for (let row = 0; row < view.length; row++) {
      const entry = itemAt(view, row);
      if (entry < 0 && layout.rows[-entry - 1]?.depth === 0) starts.push(row);
    }
    startsByView.set(view, starts);
  }
  return starts;
}

/**
 * The nearest group row above `viewRow`: any group row for a data row, a shallower one for a group row; -1 when none is above.
 * shortcut: a sparse server view gives a row after a closed group that group; read `parent` of the group index when a reader needs the exact parent.
 */
function groupParentViewRow(view: ArrayLike<number>, viewRow: number): number {
  const rows = groupLayoutOfView(view)?.rows;
  if (!rows) return -1;
  const own = groupIndexAt(view, viewRow);
  const depth = own === undefined ? Infinity : itemAt(rows, own).depth;
  for (let row = viewRow - 1; row >= 0; row--) {
    const at = groupIndexAt(view, row);
    if (at !== undefined && itemAt(rows, at).depth < depth) return row;
  }
  return -1;
}

/** The view shape of row grouping. */
export const groupViewShape: ViewShape = {
  position: (s, viewRow) => groupPositionAt(s, viewRow) ?? undefined,
  expandable: (s, viewRow) => groupRowMetaAt(s, viewRow)?.expandable ?? false,
  expanded: (s, viewRow) => groupRowMetaAt(s, viewRow)?.expanded ?? false,
  parentViewRow: groupParentViewRow,
  pageStarts: topGroupStarts,
  keyAt: (view, viewRow) => {
    const at = groupIndexAt(view, viewRow);
    return at === undefined ? undefined : groupLayoutOfView(view)?.rows[at]?.id;
  },
  viewRowOfKey: viewRowOfGroupId,
};
