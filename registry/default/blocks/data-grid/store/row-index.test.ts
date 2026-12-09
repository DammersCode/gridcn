import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRowIndexCache } from "./row-index";

type Row = { id: string; v: number };
const CHUNK = 4;

function counted() {
  let calls = 0;
  const getRowId = (row: unknown) => {
    calls++;
    return typeof row === "object" && row !== null && "id" in row && typeof row.id === "string" ? row.id : "";
  };
  return { getRowId, calls: () => calls };
}

describe("resolveIncremental", () => {
  it("finds the first row of each id across chunks, value-only rebases, invalidations, and new arrays (property)", () => {
    const ids = fc.constantFrom("a", "b", "c", "d", "e", "f", "g");
    const op = fc.oneof(
      fc.record({ kind: fc.constant("lookup" as const), rowIds: fc.array(ids, { maxLength: 5 }) }),
      fc.record({ kind: fc.constant("rebase" as const) }),
      fc.record({ kind: fc.constant("invalidate" as const) }),
      fc.record({ kind: fc.constant("replace" as const), rows: fc.array(ids, { maxLength: 20 }) }),
    );
    fc.assert(
      fc.property(fc.array(ids, { maxLength: 20 }), fc.array(op, { maxLength: 30 }), (initial, ops) => {
        const cache = createRowIndexCache(undefined, CHUNK);
        const { getRowId } = counted();
        let data: readonly Row[] = initial.map((id, v) => ({ id, v }));
        for (const step of ops) {
          if (step.kind === "rebase") {
            const prev = data;
            data = data.map((row) => ({ ...row, v: row.v + 1 }));
            cache.rebaseUpdated(prev, data, getRowId, []);
          } else if (step.kind === "invalidate") cache.invalidate();
          else if (step.kind === "replace") {
            data = step.rows.map((id, v) => ({ id, v }));
            cache.invalidate();
          } else {
            const found = cache.resolveIncremental(data, getRowId, step.rowIds);
            for (const rowId of step.rowIds) {
              const first = data.findIndex((row) => row.id === rowId);
              expect(found.get(rowId)).toBe(first === -1 ? undefined : first);
            }
          }
        }
      }),
    );
  });

  it("completes the map after one call per chunk, even when each call rebases the data, and then reads no row ids", () => {
    const cache = createRowIndexCache(undefined, CHUNK);
    const { getRowId, calls } = counted();
    let data: readonly Row[] = Array.from({ length: 10 }, (_, v) => ({ id: `r${v}`, v }));
    for (let call = 0; call < 3; call++) {
      cache.resolveIncremental(data, getRowId, ["r9"]);
      const prev = data;
      data = data.map((row) => ({ ...row }));
      cache.rebaseUpdated(prev, data, getRowId, []);
    }
    const before = calls();
    expect(cache.resolveIncremental(data, getRowId, ["r9"]).get("r9")).toBe(9);
    expect(cache.resolve(data, getRowId).size).toBe(10);
    expect(calls()).toBe(before);
  });

  it("reports each duplicate id once while the map builds in chunks", () => {
    const duplicates: string[] = [];
    const cache = createRowIndexCache((rowId) => duplicates.push(rowId), CHUNK);
    const data: readonly Row[] = ["a", "b", "a", "c", "d", "b", "e", "a"].map((id, v) => ({ id, v }));
    cache.resolveIncremental(data, counted().getRowId, []);
    cache.resolveIncremental(data, counted().getRowId, []);
    expect(duplicates).toEqual(["a", "b", "a"]);
  });
});
