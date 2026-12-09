import { vi, describe, expect, it } from "vitest";
import { createRowIndexCache } from "./row-index";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const IDS = ["a", "b", "c"];
const OPS = ["resolve", "incremental", "one", "many", "invalidate", "rebase", "replace", "write", "rewrite"] as const;

function tuples<T>(items: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : tuples(items, length - 1).flatMap((head) => items.map((item) => [...head, item]));
}

const getRowId = (row: unknown) => String(row);
const nextId = (id: string) => IDS[(IDS.indexOf(id) + 1) % IDS.length]!;

describe("row index cache (every id list of up to 4 rows over 3 ids, chunks of 1 to 3 rows, every sequence of 3 operations)", () => {
  it("answers each id with its first data index, whatever was resolved, rebased, replaced, written, or invalidated before", () => {
    let sequences = 0;
    for (let length = 0; length <= 4; length++) {
      for (const ids of tuples(IDS, length)) {
        for (let chunk = 1; chunk <= 3; chunk++) {
          for (const ops of tuples(OPS, 3)) {
            const cache = createRowIndexCache(undefined, chunk);
            let data: readonly string[] = ids;
            for (const op of ops) {
              const first = (id: string) => (data.includes(id) ? data.indexOf(id) : undefined);
              const label = `${ids} chunk ${chunk}: ${ops} at ${op}`;
              if (op === "invalidate") cache.invalidate();
              // a value-only write: a new array with the same rows
              else if (op === "rebase") cache.rebaseUpdated(data, (data = data.slice()), getRowId, []);
              // an update that gives the last row another id, declared with the id it had
              else if (op === "write") {
                const prev = data;
                const at = prev.length - 1;
                data = prev.map((id, i) => (i === at ? nextId(id) : id));
                cache.rebaseUpdated(prev, data, getRowId, at < 0 ? [] : [[prev[at]!, at]]);
              }
              // an update that keeps the first row's id
              else if (op === "rewrite") {
                const prev = data;
                cache.rebaseUpdated(prev, (data = prev.slice()), getRowId, prev.length === 0 ? [] : [[prev[0]!, 0]]);
              }
              // a new row order that no caller declared
              else if (op === "replace") data = data.slice().reverse();
              else if (op === "one") for (const id of IDS) expect(cache.resolveOne(data, getRowId, id), label).toBe(first(id));
              else if (op === "resolve") expect([...cache.resolve(data, getRowId)], label).toEqual(IDS.flatMap((id) => (first(id) === undefined ? [] : [[id, first(id)]])).sort((a, b) => Number(a[1]) - Number(b[1])));
              else {
                const found = op === "many" ? cache.resolveMany(data, getRowId, IDS) : cache.resolveIncremental(data, getRowId, IDS);
                for (const id of IDS) expect(found.get(id), label).toBe(first(id));
              }
            }
            const kept = cache.peek(data);
            for (const id of IDS) {
              const label = `${ids} chunk ${chunk}: ${ops} at the end`;
              if (kept) expect(kept.get(id), label).toBe(data.includes(id) ? data.indexOf(id) : undefined);
              expect(cache.resolveOne(data, getRowId, id), label).toBe(data.includes(id) ? data.indexOf(id) : undefined);
            }
            sequences++;
          }
        }
      }
    }
    expect(sequences).toBe((1 + 3 + 9 + 27 + 81) * 3 * OPS.length ** 3);
  });
});
