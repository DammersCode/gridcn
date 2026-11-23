import { vi } from "vitest";
import type { ServerRowsAnswer, ServerRowsRequest } from "./read-answer";

export type TreeRow = { id: string; name: string; n: number; parent: string | null };

/** Roots r0..r{roots-1}; each root `r<i>` with an even `i` has `children` children `r<i>.c<k>`, and `r0.c0` has two of its own. */
export function treeRowsOf(roots: number, children = 3): TreeRow[] {
  const rows: TreeRow[] = [];
  for (let i = 0; i < roots; i++) {
    rows.push({ id: `r${i}`, name: `root ${i}`, n: i, parent: null });
    if (i % 2 === 0) for (let k = 0; k < children; k++) rows.push({ id: `r${i}.c${k}`, name: `child ${i}.${k}`, n: k, parent: `r${i}` });
  }
  if (roots > 0 && children > 0) rows.push({ id: "r0.c0.g0", name: "grandchild 0", n: 0, parent: "r0.c0" }, { id: "r0.c0.g1", name: "grandchild 1", n: 1, parent: "r0.c0" });
  return rows;
}

type Gate = { request: ServerRowsRequest<never>; resolve: (answer: ServerRowsAnswer<TreeRow, never>) => void; reject: (error: unknown) => void };

/**
 * A server that implements the tree contract over `rows`: a request lists the children of `tree.parentId`, and under a
 * `name` filter each level keeps the rows that match or hold a match. `hold` parks the requests it names until the test answers them.
 */
export function fakeTreeServer(rows: TreeRow[], options: { hold?: (request: ServerRowsRequest<never>) => boolean } = {}) {
  const calls: ServerRowsRequest<never>[] = [];
  const parked: Gate[] = [];
  const childrenOf = (parent: string | null) => rows.filter((row) => row.parent === parent);
  const matches = (row: TreeRow, text: string): boolean => row.name.includes(text) || childrenOf(row.id).some((child) => matches(child, text));
  const answer = (request: ServerRowsRequest<never>): ServerRowsAnswer<TreeRow, never> => {
    const text = request.spec.filters.flatMap((node) => ("columnId" in node && node.columnId === "name" ? [String(node.value)] : []))[0];
    const list = childrenOf(request.tree?.parentId ?? null).filter((row) => text === undefined || matches(row, text));
    return { rows: list.slice(request.start, request.end), totalRowCount: list.length };
  };
  const fetchRows = vi.fn((request: ServerRowsRequest<never>): Promise<ServerRowsAnswer<TreeRow, never>> => {
    calls.push(request);
    if (options.hold?.(request)) return new Promise((resolve, reject) => parked.push({ request, resolve, reject }));
    return Promise.resolve(answer(request));
  });
  /** Answers the parked requests that `only` picks: with the contract's answer, or with `error` as a rejection. */
  const release = (error?: unknown, only: (request: ServerRowsRequest<never>) => boolean = () => true) => {
    for (const gate of parked.filter((entry) => only(entry.request))) {
      parked.splice(parked.indexOf(gate), 1);
      if (error === undefined) gate.resolve(answer(gate.request));
      else gate.reject(error);
    }
  };
  const hasChildren = (row: TreeRow) => childrenOf(row.id).length;
  const parentsOf = (calls: readonly ServerRowsRequest<never>[]) => calls.map((call) => call.tree?.parentId);
  return { calls, fetchRows, rows, release, parked, hasChildren, parentsOf };
}
