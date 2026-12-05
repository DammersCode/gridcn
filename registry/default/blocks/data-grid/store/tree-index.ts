import { toSafeText } from "../cell-types/safe-text";
import { parentIdOf } from "./feature-slots";
import { at as itemAt } from "../lib/typed";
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
  /** Names the first duplicate id in the development warning. */
  getRowId?: ((row: TData, index: number) => string) | undefined;
  warnOnce: WarnOnce;
}

function firstDuplicateId<TData>(rows: readonly (TData | undefined)[], idToIndex: ReadonlyMap<string, number>, getRowId: ((row: TData, index: number) => string) | undefined): string | undefined {
  if (!getRowId) return undefined;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row === undefined) continue;
    const id = getRowId(row, i);
    if (idToIndex.get(id) !== i) return id;
  }
  return undefined;
}

/** A parent id with no row or that names an unloaded row, a self-parent, a cycle, or an unloaded row makes the row a root. Only a self-parent, a cycle, and a duplicate row id warn: a missing parent is normal after a delete or a streamed child. */
export function buildTreeIndex<TData>(rows: readonly (TData | undefined)[], options: TreeIndexOptions<TData>): TreeIndex {
  const { idToIndex, getParentId, getRowId, warnOnce } = options;
  const n = rows.length;

  const parentIndex = new Int32Array(n).fill(-1);
  let misuseAt = -1;
  let loaded = 0;
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    if (row === undefined) continue;
    loaded++;
    const parentId = parentIdOf(getParentId, row, i, warnOnce);
    if (parentId == null || parentId === "") continue;
    const parent = idToIndex.get(parentId);
    if (parent === undefined || rows[parent] === undefined) continue;
    if (parent === i) misuseAt = misuseAt < 0 ? i : misuseAt;
    else parentIndex[i] = parent;
  }
  if (process.env.NODE_ENV !== "production" && idToIndex.size < loaded) warnOnce("tree duplicate row id", `getRowId returned one id for more than one row of the tree (the id ${toSafeText(firstDuplicateId(rows, idToIndex, getRowId))} and maybe others), so the children of that id show under the first of those rows. Return a unique id for every row.`);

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
      node = itemAt(parentIndex, node);
    }
    if (node !== -1 && state[node] === 1) {
      if (misuseAt < 0) misuseAt = node;
      let member = node;
      do {
        const next = itemAt(parentIndex, member);
        parentIndex[member] = -1;
        member = next;
      } while (member !== node);
    }
    for (const visited of walk) state[visited] = 2;
  }

  if (process.env.NODE_ENV !== "production" && misuseAt >= 0) warnOnce("tree parent ids", `getParentId returned the id of the row itself, or ids that form a cycle, for the row with id ${toSafeText([...idToIndex].find(([, at]) => at === misuseAt)?.[0])} and maybe others. Those rows render as roots. Return the id of another row, and keep the parent chain free of cycles.`);

  const childStart = new Int32Array(n + 1);
  let rootCount = 0;
  for (let i = 0; i < n; i++) {
    const parent = itemAt(parentIndex, i);
    if (parent === -1) rootCount++;
    else childStart[parent + 1] = itemAt(childStart, parent + 1) + 1;
  }
  for (let i = 0; i < n; i++) childStart[i + 1] = itemAt(childStart, i + 1) + itemAt(childStart, i);
  const childList = new Int32Array(n - rootCount);
  const roots = new Int32Array(rootCount);
  const fill = childStart.slice(0, n);
  let rootAt = 0;
  for (let i = 0; i < n; i++) {
    const parent = itemAt(parentIndex, i);
    if (parent === -1) roots[rootAt++] = i;
    else {
      const slot = itemAt(fill, parent);
      fill[parent] = slot + 1;
      childList[slot] = i;
    }
  }

  const depth = new Int32Array(n).fill(-1);
  const pending: number[] = [];
  for (let i = 0; i < n; i++) {
    let node = i;
    while (node !== -1 && depth[node] === -1) {
      pending.push(node);
      node = itemAt(parentIndex, node);
    }
    let level = node === -1 ? 0 : itemAt(depth, node) + 1;
    for (let member = pending.pop(); member !== undefined; member = pending.pop()) depth[member] = level++;
  }

  return { parentIndex, depth, roots, childStart, childList };
}
