import { aggregateNumber, aggregateNumbers, aggregateRows } from "../aggregate";
import type { AggregateReducer, GroupKey, GroupLayout, GroupNode, GroupPathSegment, ServerPivotLayout } from "../group-types";
import { groupIdOf, groupKeyOf, groupKeyText, type OpenTest } from "../store/group-state";
import type { CellAccessor } from "./build-view-index";
import { sortCollator } from "./sort-collator";
import { at } from "../lib/typed";

/** A column and the reducer that aggregates its values in each group. */
export type GroupAggregateSpec = { columnId: string; reducer: AggregateReducer<unknown> };

/** The input of a group view build: the leaf rows, the group columns and the aggregates. */
export type GroupBuildInput = {
  /** Data indices after the filters and the sorts that are not on a group column, in leaf order. */
  leaves: readonly number[];
  accessor: CellAccessor;
  groupBy: readonly string[];
  /** The direction of an active sort on a group column; a column without one orders ascending. */
  directions?: ReadonlyMap<string, "asc" | "desc"> | undefined;
  aggregates?: readonly GroupAggregateSpec[] | undefined;
  /** The data row at an index, for function reducers; `undefined` marks an unloaded row, which makes the build give up. */
  rowAt?: ((rowIndex: number) => unknown) | undefined;
  labelOf?: ((columnId: string, key: GroupKey, rowIndex: number) => string) | undefined;
  onReducerError?: ((columnId: string, error: unknown) => void) | undefined;
};

/** One group with its children; the innermost level holds `leaves`, the others `groups`. */
export type GroupBucket = { node: GroupNode; parent: GroupBucket | null; groups: GroupBucket[] | null; leaves: number[] | null };

/** `pivot` holds the held set of a client pivot: its innermost groups never lay out their rows. */
export type GroupTree = { roots: GroupBucket[]; leafCount: number; owners?: Map<number, GroupBucket> | undefined; leavesInOrder?: number[] | undefined; pivot?: ServerPivotLayout | undefined; reduced?: ReducedNumbers | undefined };

/** The numbers that the named reducers read from each row of `data`, kept between ticks so a tick reads only the rows it wrote; `null` until a second tick in a row needs them. */
type ReducedNumbers = { data: readonly unknown[]; numbers: Map<string, Float64Array> | null };

/** The data arrays before and after a write. */
type DataWrite = { previous: readonly unknown[]; next: readonly unknown[] };

/** A built group view: the view index and its group layout. */
export type GroupedView = { viewIndex: number[]; layout: GroupLayout };

/** Gives the reader of one column: a function from a data index to the raw value. */
type Source = (columnId: string) => (rowIndex: number) => unknown;

const rawSource = (accessor: CellAccessor): Source => {
  const { getValue } = accessor;
  return (columnId) => (getValue ? (rowIndex) => getValue(rowIndex, columnId) : (rowIndex) => accessor.getText(rowIndex, columnId));
};

/** Each row's group key text at one column as a small id: `texts[ids[row]]`. */
type KeyIds = { ids: Int32Array; texts: string[] };

type NamedReducer = Extract<AggregateReducer, string>;

/** Gives the number a named reducer reads from each row of one column, by data index. */
type NumbersOf = (columnId: string, reducer: NamedReducer) => Float64Array;

/** The columns of a build: `source` reads a value, `keyIdsOf` gives every row's group key id, `numbersOf` the numbers a reducer reads. */
type DenseColumns = { source: Source; keyIdsOf: (columnId: string) => KeyIds; numbersOf: NumbersOf };

/** Gets each column of `rows` through the accessor once, in data order, then answers from dense arrays. */
function denseColumns(accessor: CellAccessor, rows: readonly number[]): DenseColumns {
  const raw = rawSource(accessor);
  let size = 0;
  for (const row of rows) if (row >= size) size = row + 1;
  const member = new Uint8Array(size);
  for (const row of rows) member[row] = 1;
  const valuesByColumn = new Map<string, unknown[]>();
  const valuesOf = (columnId: string): unknown[] => {
    let values = valuesByColumn.get(columnId);
    if (!values) {
      const get = raw(columnId);
      values = new Array<unknown>(size).fill(undefined);
      // data order, not leaf order: rows sit in memory in data order, so the reads stay cache friendly at 1M rows
      for (let row = 0; row < size; row++) if (member[row] === 1) values[row] = get(row);
      valuesByColumn.set(columnId, values);
    }
    return values;
  };
  const keyIdsByColumn = new Map<string, KeyIds>();
  const numbersByReducer = new Map<string, Float64Array>();
  return {
    numbersOf: (columnId, reducer) => {
      const key = `${reducer} ${columnId}`;
      let numbers = numbersByReducer.get(key);
      if (!numbers) {
        const values = valuesOf(columnId);
        numbers = new Float64Array(size).fill(Number.NaN);
        for (let row = 0; row < size; row++) if (member[row] === 1) numbers[row] = aggregateNumber(reducer, values[row]);
        numbersByReducer.set(key, numbers);
      }
      return numbers;
    },
    source: (columnId) => {
      const values = valuesOf(columnId);
      return (rowIndex) => values[rowIndex];
    },
    keyIdsOf: (columnId) => {
      let keyIds = keyIdsByColumn.get(columnId);
      if (!keyIds) {
        const values = valuesOf(columnId);
        const ids = new Int32Array(size);
        const texts: string[] = [];
        const idOfText = new Map<string, number>();
        for (let row = 0; row < size; row++) {
          if (member[row] !== 1) continue;
          const key = groupKeyOf(values[row]);
          const text = typeof key === "string" ? key : groupKeyText(key);
          let id = idOfText.get(text);
          if (id === undefined) {
            id = texts.length;
            idOfText.set(text, id);
            texts.push(text);
          }
          ids[row] = id;
        }
        keyIds = { ids, texts };
        keyIdsByColumn.set(columnId, keyIds);
      }
      return keyIds;
    },
  };
}

function aggregatesOf(rows: readonly number[], input: Pick<GroupBuildInput, "aggregates" | "rowAt" | "onReducerError">, source: Source, numbersOf?: NumbersOf): Record<string, unknown> {
  const out = Object.create(null) as Record<string, unknown>; // Object.create(null) is typed any; the record has no prototype keys
  for (const { columnId, reducer } of input.aggregates ?? []) {
    try {
      out[columnId] = numbersOf && typeof reducer === "string" ? aggregateNumbers(reducer, rows, numbersOf(columnId, reducer), source(columnId)) : aggregateRows(reducer, rows, source(columnId), input.rowAt);
    } catch (error) {
      input.onReducerError?.(columnId, error);
      out[columnId] = null;
    }
  }
  return out;
}

function orderedGroups(groups: Map<string, { key: GroupKey; rows: number[] }>, columnId: string, input: GroupBuildInput): { key: GroupKey; rows: number[] }[] {
  const empty = groups.get("");
  const rest = [...groups.entries()].filter(([text]) => text !== "");
  const direction = input.directions?.get(columnId) === "desc" ? -1 : 1;
  const compare = input.accessor.compare?.(columnId);
  const collator = sortCollator();
  rest.sort(([textA, a], [textB, b]) => {
    const raw = compare ? compare(at(a.rows, 0), at(b.rows, 0)) : collator.compare(textA, textB);
    const result = Number.isFinite(raw) ? raw : 0;
    if (result !== 0) return direction * result;
    return textA < textB ? -1 : textA > textB ? 1 : 0;
  });
  const ordered = rest.map(([, group]) => group);
  return empty ? [...ordered, empty] : ordered;
}

function bucketLevel(rows: readonly number[], level: number, path: readonly GroupPathSegment[], input: GroupBuildInput, columns: DenseColumns): GroupBucket[] {
  const columnId = at(input.groupBy, level);
  const value = columns.source(columnId);
  const { ids, texts } = columns.keyIdsOf(columnId);
  const byId = new Map<number, { key: GroupKey; rows: number[] }>();
  for (const row of rows) {
    const id = ids[row] ?? 0;
    const group = byId.get(id);
    if (group) group.rows.push(row);
    // the first row in leaf order gives the key, so 1 and "1" in one group keep the key they had
    else byId.set(id, { key: groupKeyOf(value(row)), rows: [row] });
  }
  const groups = new Map(Array.from(byId, ([id, group]) => [texts[id] ?? "", group] as const));
  const innermost = level === input.groupBy.length - 1;
  return orderedGroups(groups, columnId, input).map(({ key, rows: members }) => {
    const here = [...path, { columnId, key }];
    const children = innermost ? null : bucketLevel(members, level + 1, here, input, columns);
    const node: GroupNode = {
      id: groupIdOf(here),
      depth: level,
      columnId,
      key,
      label: key === null ? "" : (input.labelOf?.(columnId, key, at(members, 0)) ?? groupKeyText(key)),
      count: members.length,
      childCount: children ? children.length : members.length,
      aggregates: aggregatesOf(members, input, columns.source, columns.numbersOf),
    };
    const bucket: GroupBucket = { node, parent: null, groups: children, leaves: innermost ? members : null };
    if (children) for (const child of children) child.parent = bucket;
    return bucket;
  });
}

/** Buckets `input.leaves` by `input.groupBy`, level by level, keeping each group's rows in leaf order. `null` when a leaf is an unloaded row. */
export function buildGroupTree(input: GroupBuildInput): GroupTree | null {
  if (input.rowAt) for (const row of input.leaves) if (input.rowAt(row) === undefined) return null;
  return { roots: bucketLevel(input.leaves, 0, [], input, denseColumns(input.accessor, input.leaves)), leafCount: input.leaves.length };
}

/** Lays the tree out as view entries: a group entry (below 0) per group, and its rows only while it is open. */
export function flattenGroupTree(tree: GroupTree, isOpen: OpenTest): GroupedView {
  const viewIndex: number[] = [];
  const rows: GroupNode[] = [];
  const visit = (buckets: readonly GroupBucket[]): void => {
    for (const bucket of buckets) {
      rows.push(bucket.node);
      viewIndex.push(-rows.length);
      if (!isOpen(bucket.node.id, bucket.node.depth + 1)) continue;
      if (bucket.groups) visit(bucket.groups);
      else if (!tree.pivot && bucket.leaves) for (const row of bucket.leaves) viewIndex.push(row);
    }
  };
  visit(tree.roots);
  return { viewIndex, layout: tree.pivot ? { rows, leafCount: tree.leafCount, tree, pivot: tree.pivot } : { rows, leafCount: tree.leafCount, tree } };
}

/** The grouped view of `input.leaves`, or `null` when a leaf is an unloaded row. */
export function buildGroupView(input: GroupBuildInput, isOpen: OpenTest): GroupedView | null {
  const tree = buildGroupTree(input);
  return tree ? flattenGroupTree(tree, isOpen) : null;
}

/** Every row of the result in view order, collapsed groups included. */
export function leavesOfTree(tree: GroupTree): number[] {
  if (tree.leavesInOrder) return tree.leavesInOrder;
  const out: number[] = [];
  const visit = (buckets: readonly GroupBucket[]): void => {
    for (const bucket of buckets) {
      if (bucket.groups) visit(bucket.groups);
      else if (bucket.leaves) for (const row of bucket.leaves) out.push(row);
    }
  };
  visit(tree.roots);
  tree.leavesInOrder = out;
  return out;
}

/** The innermost bucket of each row of the tree, by data index. */
export function ownersOf(tree: GroupTree): Map<number, GroupBucket> {
  if (tree.owners) return tree.owners;
  const owners = new Map<number, GroupBucket>();
  const visit = (buckets: readonly GroupBucket[]): void => {
    for (const bucket of buckets) {
      if (bucket.groups) visit(bucket.groups);
      else if (bucket.leaves) for (const row of bucket.leaves) owners.set(row, bucket);
    }
  };
  visit(tree.roots);
  tree.owners = owners;
  return owners;
}

/** The group ids that hold the row at `dataIndex`, innermost first; empty when the row is in no group. */
export function groupIdsOfRow(tree: GroupTree, dataIndex: number): string[] {
  const ids: string[] = [];
  for (let bucket = ownersOf(tree).get(dataIndex) ?? null; bucket; bucket = bucket.parent) ids.push(bucket.node.id);
  return ids;
}

/** Carries the kept numbers of `tree` through a write to `touchedRows`, also one that no aggregate column names: a derived column can read any field. */
export function followReducedNumbers(tree: GroupTree, touchedRows: readonly number[], accessor: CellAccessor, { previous, next }: DataWrite): void {
  if (tree.reduced?.data !== previous) return;
  tree.reduced.data = next;
  const source = rawSource(accessor);
  const owners = ownersOf(tree);
  for (const [key, column] of tree.reduced.numbers ?? []) {
    const reducer = key.slice(0, key.indexOf(" ")) as NamedReducer; // keptNumbers starts each key with the reducer name
    const value = source(key.slice(reducer.length + 1));
    for (const row of touchedRows) if (owners.has(row)) column[row] = aggregateNumber(reducer, value(row));
  }
}

/**
 * The numbers of `next` for the named reducers. `undefined` while reading the stale groups costs less: they hold under half of
 * the rows, or no earlier tick in a row needed the numbers, so a grid whose ticks and edits alternate never builds them in vain.
 */
function keptNumbers(tree: GroupTree, stale: ReadonlySet<GroupBucket>, source: Source, next: readonly unknown[]): NumbersOf | undefined {
  const followed = tree.reduced?.data === next;
  if (!followed || !tree.reduced?.numbers) {
    let reads = 0;
    for (const bucket of stale) reads += bucket.leaves?.length ?? 0;
    if (reads * 2 < tree.leafCount) return undefined;
    tree.reduced = { data: next, numbers: followed ? new Map() : null };
  }
  const { numbers } = tree.reduced;
  if (!numbers) return undefined;
  const owners = ownersOf(tree);
  return (columnId, reducer) => {
    const key = `${reducer} ${columnId}`;
    let column = numbers.get(key);
    if (!column) {
      const value = source(columnId);
      column = new Float64Array(next.length);
      for (const row of owners.keys()) column[row] = aggregateNumber(reducer, value(row));
      numbers.set(key, column);
    }
    return column;
  };
}

/**
 * Reduces again the groups that hold the touched rows, and their parents, over the kept buckets; `null` reduces every group.
 * Returns the replaced nodes by id; the buckets point at the new nodes afterwards. `write` names the data arrays before and after the write to `touchedRows`.
 */
export function refreshGroupAggregates(tree: GroupTree, touchedRows: readonly number[] | null, input: Pick<GroupBuildInput, "accessor" | "aggregates" | "rowAt" | "onReducerError">, write?: DataWrite): Map<string, GroupNode> {
  const source = rawSource(input.accessor);
  const stale = new Set<GroupBucket>();
  if (touchedRows === null) {
    const visit = (buckets: readonly GroupBucket[]): void => {
      for (const bucket of buckets) {
        stale.add(bucket);
        if (bucket.groups) visit(bucket.groups);
      }
    };
    visit(tree.roots);
  } else {
    const owners = ownersOf(tree);
    for (const row of touchedRows) for (let bucket = owners.get(row) ?? null; bucket && !stale.has(bucket); bucket = bucket.parent) stale.add(bucket);
  }
  const replaced = new Map<string, GroupNode>();
  const leavesOf = (bucket: GroupBucket): number[] => bucket.leaves ?? bucket.groups?.flatMap(leavesOf) ?? [];
  if (touchedRows && write) followReducedNumbers(tree, touchedRows, input.accessor, write);
  const numbersOf = touchedRows && write ? keptNumbers(tree, stale, source, write.next) : undefined;
  for (const bucket of stale) {
    bucket.node = { ...bucket.node, aggregates: aggregatesOf(leavesOf(bucket), input, source, numbersOf) };
    replaced.set(bucket.node.id, bucket.node);
  }
  return replaced;
}
