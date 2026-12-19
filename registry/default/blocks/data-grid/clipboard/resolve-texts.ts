import type { DataGridStoreState } from "../store/types";
import type { ViewCoord } from "../types";
import { isThenable } from "../store/async-gate";
import { at } from "../lib/typed";
import { pasteColumns } from "./paste-target-ids";

/**
 * Calls each touched column's `resolveTexts` once with the column's distinct texts. Returns `undefined`
 * when no hook answered with a promise, so a sync paste keeps its straight-line cost.
 */
export function resolveColumnTexts(s: DataGridStoreState, cells: readonly (readonly string[])[], target: ViewCoord, signal: () => AbortSignal): Promise<void> | undefined {
  const pending: Promise<void>[] = [];
  const width = cells.reduce((max, row) => Math.max(max, row.length), 0);
  const targetCols = pasteColumns(s, target.col);
  for (let c = 0; c < width && c < targetCols.length; c++) {
    const column = at(s.visibleColumns, at(targetCols, c));
    const resolveTexts = s.cellTypes[column.type ?? "text"]?.resolveTexts;
    if (!resolveTexts) continue;
    const texts = new Set<string>();
    for (const row of cells) texts.add(row[c] ?? "");
    texts.delete("");
    const answer = resolveTexts.call(s.cellTypes[column.type ?? "text"], [...texts], column.options, { signal: signal() });
    if (isThenable(answer)) pending.push(Promise.resolve(answer));
  }
  return pending.length > 0 ? Promise.all(pending).then(() => undefined) : undefined;
}
