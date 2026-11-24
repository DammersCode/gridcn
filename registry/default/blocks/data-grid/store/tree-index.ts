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

export interface TreeIndexOptions<TData> {
  /** The row index cache: first row wins a duplicate id. */
  idToIndex: ReadonlyMap<string, number>;
  getParentId: (row: TData, index: number) => string | null | undefined;
  warnOnce: (key: string, message: string) => void;
}

export const childrenOf = (tree: TreeIndex, index: number): Int32Array => tree.childList.subarray(tree.childStart[index], tree.childStart[index + 1]);

/** A parent id with no row or that names an unloaded row, a self-parent, a cycle, or an unloaded row makes the row a root. Only a self-parent and a cycle warn: a missing parent is normal after a delete or a streamed child. */
export function buildTreeIndex<TData>(rows: readonly (TData | undefined)[], options: TreeIndexOptions<TData>): TreeIndex {
  const { idToIndex, getParentId, warnOnce } = options;
  const n = rows.length;

  const parentIndex = new Int32Array(n).fill(-1);
  let misuse = false;
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    if (row === undefined) continue;
    const parentId = getParentId(row, i);
    if (parentId == null || parentId === "") continue;
    const parent = idToIndex.get(parentId);
    if (parent === undefined || rows[parent] === undefined) continue;
    if (parent === i) misuse = true;
    else parentIndex[i] = parent;
  }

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

  if (misuse) warnOnce("tree parent ids", "getParentId returned the id of the row itself, or ids that form a cycle. Those rows render as roots. Return the id of another row, and keep the parent chain free of cycles.");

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
