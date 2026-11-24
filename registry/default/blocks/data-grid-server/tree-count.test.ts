import { describe, expect, it, vi } from "vitest";
import { createGroupStore, listFor, type GroupList, type GroupStore } from "./group-lists";
import { countFromAnswers, landTreeAnswer, layoutTreeView, startRefresh, treeListFor } from "./tree-lists";

type Row = { id: string };

const SIZE = 20;
const LENGTHS = [0, 1, 19, 20, 21, 39, 40, 41, 45, 60];

const serverList = (length: number, version = 0): Row[] => Array.from({ length }, (_, i) => ({ id: `v${version}.${i}` }));

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

let stamp = 0;
const answer = (store: GroupStore<Row>, list: GroupList<Row>, rows: readonly Row[], block: number) => landTreeAnswer(store, list, { block, rows: rows.slice(block * SIZE, (block + 1) * SIZE), total: undefined, stamp: ++stamp, keep: () => false, warn: vi.fn() });

/** Answers every block in view that holds placeholder rows, as the hook asks for them, until none is left. */
function fillPlaceholders(store: GroupStore<Row>, list: GroupList<Row>, rows: readonly Row[]) {
  for (let round = 0; round < 10; round++) {
    const missing = Array.from({ length: Math.ceil((list.count ?? 0) / SIZE) }, (_, block) => block).filter((block) => !list.blocks.has(block));
    if (missing.length === 0) return;
    for (const block of missing) answer(store, list, rows, block);
  }
}

/** Blocks 0 up to the one that holds the end of a list of `length` rows: the last one answers short or empty. */
const blocksTo = (length: number) => Array.from({ length: Math.floor(length / SIZE) + 1 }, (_, block) => block);

/** The rows a tree store shows for its root list, as ids; a placeholder is `undefined`. */
const shown = (store: GroupStore<Row>) => layoutTreeView(store, { isOpen: () => false, statusOf: () => undefined, hasChildren: () => false, openAll: false, warn: vi.fn() }).data.map((row) => row?.id);

const freshStore = () => createGroupStore<Row>([], SIZE, false, { idOf: (row) => row.id, isOpen: () => true });

describe("the count of a tree list without totalRowCount", () => {
  it("ends at the first short block and keeps one placeholder past the last full block", () => {
    expect(countFromAnswers(new Map([[0, 20], [1, 20]]), SIZE)).toBe(41);
    expect(countFromAnswers(new Map([[2, 0], [1, 20], [0, 20]]), SIZE)).toBe(40);
    expect(countFromAnswers(new Map([[0, 20], [1, 2], [2, 20]]), SIZE)).toBe(22);
    expect(countFromAnswers(new Map([[0, 0]]), SIZE)).toBe(0);
  });

  it.each(LENGTHS)("shows exactly the %s rows of the server list for every landing order", (length) => {
    const rows = serverList(length);
    for (const order of permutations(blocksTo(length))) {
      const store = freshStore();
      const list = listFor(store, [], null);
      for (const block of order) answer(store, list, rows, block);
      expect(shown(store)).toEqual(rows.map((row) => row.id));
      expect([...list.blocks.keys()].every((block) => block * SIZE < length)).toBe(true);
    }
  });

  it.each(LENGTHS.filter((length) => length > 0 && length % SIZE === 0))("keeps one placeholder past a full last block of %s rows until the next block answers", (length) => {
    const rows = serverList(length);
    for (const order of permutations(blocksTo(length).slice(0, -1))) {
      const store = freshStore();
      const list = listFor(store, [], null);
      for (const block of order) answer(store, list, rows, block);
      expect(shown(store)).toEqual([...rows.map((row) => row.id), undefined]);
    }
  });

  it.each([
    [45, 40],
    [40, 45],
    [60, 21],
    [21, 60],
    [41, 0],
    [0, 41],
    [20, 19],
    [19, 20],
  ])("shows the new rows after a refresh from %s to %s rows, for every landing order", (from, to) => {
    const before = serverList(from, 0);
    const after = serverList(to, 1);
    const blocks = blocksTo(Math.max(from, to));
    for (const order of permutations(blocks)) {
      const store = freshStore();
      const list = treeListFor(store, "p");
      for (const block of blocksTo(from)) answer(store, list, before, block);
      for (const block of order) answer(store, list, after, block);
      fillPlaceholders(store, list, after);
      expect(list.count).toBe(to);
      expect(list.entries.slice(0, to).map((row) => (row as Row | undefined)?.id)).toEqual(after.map((row) => row.id));
      expect([...list.blocks.keys()].every((block) => block * SIZE < to)).toBe(true);
    }
  });

  it("forgets the answers of the blocks a refresh does not ask again, so a list that grows back loads its tail", () => {
    const store = freshStore();
    const list = treeListFor(store, "p");
    const shrunk = serverList(22, 1);
    for (const block of blocksTo(45)) answer(store, list, serverList(45), block);
    for (const block of [2, 1, 0]) answer(store, list, shrunk, block);
    expect(list.count).toBe(22);
    const grown = serverList(45, 2);
    startRefresh(list, new Map([[`${list.id}|0`, true], [`${list.id}|1`, true]]));
    for (const block of [1, 0]) answer(store, list, grown, block);
    fillPlaceholders(store, list, grown);
    expect(list.count).toBe(45);
    expect(list.entries.map((row) => (row as Row | undefined)?.id)).toEqual(grown.map((row) => row.id));
  });
});
