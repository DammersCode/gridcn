import { toSafeText } from "../cell-types/safe-text";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export interface TreeIndex {
  /** Data index of each row's parent, or -1 for a root. */
  readonly parentIndex: Int32Array;
  readonly depth: Int32Array;
  /** Root data indexes in data order. */
  readonly roots: Int32Array;
  /** Children of data index `i` are `childList[childStart[i]..childStart[i + 1]]`, in data order. */
  readonly childStart: Int32Array;
  readonly childList: Int32Array;
}

type GetParentId<TData> = (row: TData, index: number) => string | null | undefined;
type WarnOnce = (key: string, message: string) => void;

interface TreeIndexOptions<TData> {
  /** The row index cache: first row wins a duplicate id. */
  idToIndex: ReadonlyMap<string, number>;
  getParentId: GetParentId<TData>;
  warnOnce: WarnOnce;
}

/** The parent id of `row`; a throw warns once and makes the row a root. */
export function parentIdOf<TData>(getParentId: GetParentId<TData>, row: TData, index: number, warnOnce: WarnOnce): string | null | undefined {
  try {
    return getParentId(row, index);
  } catch (error) {
    if (process.env.NODE_ENV !== "production") warnOnce("tree parent id threw", `getParentId threw for data row ${index}, so the row renders as a root. Catch the error inside getParentId and return null for a root row: ${toSafeText(error)}`);
    return null;
  }
}

/** A parent id with no row or that names an unloaded row, a self-parent, a cycle, or an unloaded row makes the row a root. Only a self-parent, a cycle, and a duplicate row id warn: a missing parent is normal after a delete or a streamed child. */
export function buildTreeIndex<TData>(rows: readonly (TData | undefined)[], options: TreeIndexOptions<TData>): TreeIndex {
  const { idToIndex, getParentId, warnOnce } = options;
  const n = rows.length;

  const parentIndex = new Int32Array(n).fill(-1);
  let misuse = false;
  let loaded = 0;
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    if (row === undefined) continue;
    loaded++;
    const parentId = parentIdOf(getParentId, row, i, warnOnce);
    if (parentId == null || parentId === "") continue;
    const parent = idToIndex.get(parentId);
    if (parent === undefined || rows[parent] === undefined) continue;
    if (parent === i) misuse = true;
    else parentIndex[i] = parent;
  }
  if (process.env.NODE_ENV !== "production" && idToIndex.size < loaded) warnOnce("tree duplicate row id", "getRowId returned one id for more than one row of the tree, so the children of that id show under the first of those rows. Return a unique id for every row.");

  // 0 = unvisited, 1 = on the current walk, 2 = settled
  const state = new Uint8Array(n);
  const walk: number[] = [];
  for (let start = 0; start < n; start++) {
    if (state[start] !== 0) continue;
    walk.length = 0;
    let node = start;
    while (node !== -1 && state[node] === 0) {
      state[node] = 1;
      walk.push(node);
      node = parentIndex[node]!;
    }
    if (node !== -1 && state[node] === 1) {
      misuse = true;
      let member = node;
      do {
        const next = parentIndex[member]!;
        parentIndex[member] = -1;
        member = next;
      } while (member !== node);
    }
    for (const visited of walk) state[visited] = 2;
  }

  if (process.env.NODE_ENV !== "production" && misuse) warnOnce("tree parent ids", "getParentId returned the id of the row itself, or ids that form a cycle. Those rows render as roots. Return the id of another row, and keep the parent chain free of cycles.");

  const childStart = new Int32Array(n + 1);
  let rootCount = 0;
  for (let i = 0; i < n; i++) {
    const parent = parentIndex[i]!;
    if (parent === -1) rootCount++;
    else childStart[parent + 1]!++;
  }
  for (let i = 0; i < n; i++) childStart[i + 1]! += childStart[i]!;
  const childList = new Int32Array(n - rootCount);
  const roots = new Int32Array(rootCount);
  const fill = childStart.slice(0, n);
  let rootAt = 0;
  for (let i = 0; i < n; i++) {
    const parent = parentIndex[i]!;
    if (parent === -1) roots[rootAt++] = i;
    else childList[fill[parent]!++] = i;
  }

  const depth = new Int32Array(n).fill(-1);
  const pending: number[] = [];
  for (let i = 0; i < n; i++) {
    let node = i;
    while (node !== -1 && depth[node] === -1) {
      pending.push(node);
      node = parentIndex[node]!;
    }
    let level = node === -1 ? 0 : depth[node]! + 1;
    while (pending.length > 0) depth[pending.pop()!] = level++;
  }

  return { parentIndex, depth, roots, childStart, childList };
}
