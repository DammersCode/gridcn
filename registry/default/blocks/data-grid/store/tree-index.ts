import { createWarnOnce } from "../is-dev";

export interface TreeIndex {
  /** Data index of each row's parent, or -1 for a root. */
  readonly parentIndex: Int32Array;
  /** Child data indexes per data index, in data order. */
  readonly children: readonly (readonly number[])[];
  /** Root data indexes in data order. */
  readonly roots: readonly number[];
  readonly depth: Int32Array;
}

export interface TreeIndexOptions<TData> {
  getRowId: (row: TData, index: number) => string;
  getParentId: (row: TData, index: number) => string | null | undefined;
  warnOnce?: (key: string, message: string) => void;
}

const fallbackWarnOnce = createWarnOnce();

/** A parent id with no row, a self-parent, or a cycle makes the row a root. */
export function buildTreeIndex<TData>(rows: readonly TData[], options: TreeIndexOptions<TData>): TreeIndex {
  const { getRowId, getParentId, warnOnce = fallbackWarnOnce } = options;
  const n = rows.length;
  const indexById = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const id = getRowId(rows[i]!, i);
    if (!indexById.has(id)) indexById.set(id, i);
  }

  const parentIndex = new Int32Array(n).fill(-1);
  let invalid = false;
  for (let i = 0; i < n; i++) {
    const parentId = getParentId(rows[i]!, i);
    if (parentId == null || parentId === "") continue;
    const parent = indexById.get(parentId);
    if (parent === undefined || parent === i) invalid = true;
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
      invalid = true;
      let member = node;
      do {
        const next = parentIndex[member]!;
        parentIndex[member] = -1;
        member = next;
      } while (member !== node);
    }
    for (const visited of walk) state[visited] = 2;
  }

  if (invalid) {
    warnOnce(
      "tree parent ids",
      "getParentId returned an id that matches no row, the row itself, or a cycle. Those rows render as roots.",
    );
  }

  const children: number[][] = Array.from({ length: n }, () => []);
  const roots: number[] = [];
  for (let i = 0; i < n; i++) {
    const parent = parentIndex[i]!;
    if (parent === -1) roots.push(i);
    else children[parent]!.push(i);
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

  return { parentIndex, children, roots, depth };
}
