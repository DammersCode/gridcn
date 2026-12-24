import { describe, expect, it } from "vitest";
import { evictedBlocksIn, shiftBlocks, type SeqBlock } from "./sequence-eviction";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const blocksOf = (count: number, size = 50): SeqBlock[] => Array.from({ length: count }, (_, i) => ({ local: i * size, length: size, server: i * size, serverEnd: (i + 1) * size, cursor: i, evicted: false }));

describe("100k rows", () => {
  it("follows an insert at the top without copying the 2,000 blocks after it", () => {
    const blocks = blocksOf(2000);
    const last = blocks[1999]!;
    expect(shiftBlocks(blocks, 0, 1)[1999]).toBe(last);
    expect(last.local).toBe(1999 * 50 + 1);
  });

  it("looks up the evicted blocks of a window in constant time per scroll report", () => {
    const blocks = blocksOf(2000);
    for (let index = 0; index < 1900; index++) blocks[index]!.evicted = true;
    const plain = bestMs(() => {
      let hits = 0;
      for (let scroll = 0; scroll < 20_000; scroll++) {
        const start = (scroll * 5) % 99_000;
        let low = 0;
        let high = blocks.length;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (blocks[mid]!.local + blocks[mid]!.length <= start) low = mid + 1;
          else high = mid;
        }
        for (let index = low; index < blocks.length && blocks[index]!.local < start + 80; index++) if (blocks[index]!.evicted) hits++;
      }
      return hits;
    });
    const ms = bestMs(() => {
      for (let scroll = 0; scroll < 20_000; scroll++) evictedBlocksIn(blocks, { start: (scroll * 5) % 99_000, end: ((scroll * 5) % 99_000) + 80 });
    }, 3);
    expect(ms).toBeLessThan(budget({ floor: 50, cap: 250, k: 20, reference: plain }));
  });
});
