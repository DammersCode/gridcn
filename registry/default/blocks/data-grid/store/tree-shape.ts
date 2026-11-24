import type { TreeView } from "../sort-filter/build-tree-view";
import { viewRowOfDataIndex } from "./row-index";
import type { ViewShape } from "./view-shape";

/** Indent steps a tree row at `level` shows: at most 31, so deeper rows keep their true `aria-level` without the indent. */
export const treeIndentSteps = (level: number): number => Math.min(Math.max(level - 1, 0), 31);

/**
 * The view shape of a flattened tree, for the rows `start..end` of its full view. A page starts at a root, so every parent of a
 * page row sits on the page. On a page the roots count the page, as the top-level groups do; deeper rows keep their sibling counts.
 */
export function treeViewShape(tree: TreeView, rowId: (dataIndex: number) => string, idToIndex: ReadonlyMap<string, number>, start = 0, end = tree.viewIndex.length): ViewShape {
  const paged = start > 0 || end < tree.viewIndex.length;
  const inPage = (viewRow: number) => viewRow >= 0 && viewRow < end - start;
  let starts: number[] | null = null;
  const rootStarts = (): number[] => {
    if (!starts) {
      starts = [];
      for (let row = start; row < end; row++) if (tree.level[row] === 1) starts.push(row - start);
    }
    return starts;
  };
  return {
    position(_s, viewRow) {
      if (!inPage(viewRow)) return undefined;
      const row = start + viewRow;
      const level = tree.level[row]!;
      if (level > 1 || !paged) return { level, posInSet: tree.posInSet[row]!, setSize: tree.setSize[row]! };
      return { level, posInSet: tree.posInSet[row]! - tree.posInSet[start]! + 1, setSize: rootStarts().length };
    },
    expandable: (_s, viewRow) => inPage(viewRow) && tree.expandable[start + viewRow] === 1,
    expanded: (_s, viewRow) => inPage(viewRow) && tree.expanded[start + viewRow] === 1,
    parentViewRow(_view, viewRow) {
      if (!inPage(viewRow)) return -1;
      const parent = tree.parentViewRow[start + viewRow]!;
      return parent < start ? -1 : parent - start;
    },
    pageStarts: rootStarts,
    keyAt(view, viewRow) {
      const dataIndex = view[viewRow];
      return dataIndex === undefined || dataIndex < 0 ? undefined : rowId(dataIndex);
    },
    viewRowOfKey(view, key) {
      const dataIndex = idToIndex.get(key);
      return dataIndex === undefined ? -1 : viewRowOfDataIndex(view, dataIndex);
    },
    slice: (from, to) => treeViewShape(tree, rowId, idToIndex, start + from, start + to),
  };
}
