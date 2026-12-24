import { describe, expect, it } from "vitest";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { createDataGridStore } from "../store/create-store";
import { computeRowEditsBatch } from "../store/commit";
import type { InternalSyncProps } from "../store/types";
import { resolveCopyScope } from "./copy-scope";
import { parseClipboard } from "./parse-clipboard";
import { serializeCells } from "./serialize-cells";
import { copyCells, pasteText } from "./use-grid-clipboard";

const ROW_COUNT = 20_000;
const KINDS = ["number", "date", "select", "text", "number"] as const;
const COLUMN_COUNT = 10;
const CHOICES = ["red", "green", "blue", "amber"];

type Row = { [key: string]: string | number } & { id: string };

const columns = Array.from({ length: COLUMN_COUNT }, (_, c) => {
  const type = KINDS[c % KINDS.length]!;
  return { id: `c${c}`, header: `C${c}`, accessorKey: `c${c}`, type, ...(type === "select" ? { options: { choices: CHOICES.map((value) => ({ value, label: value })) } } : {}) };
});

const valueOf = (type: (typeof KINDS)[number], row: number, salt: number): string | number =>
  type === "number" ? row * 3 + salt : type === "date" ? `20${10 + ((row + salt) % 20)}-0${1 + (row % 9)}-1${row % 10}` : type === "select" ? CHOICES[(row + salt) % CHOICES.length]! : `text ${row} "${salt}"`;

function makeRows(salt: number): Row[] {
  return Array.from({ length: ROW_COUNT }, (_, r) => {
    const row: Row = { id: `r${r}` };
    columns.forEach((column, c) => (row[`c${c}`] = valueOf(column.type, r, salt + c)));
    return row;
  });
}

function makeStore() {
  const store = createDataGridStore({ defaultData: makeRows(0), columns, getRowId: (row: Row) => row.id, maxWriteCells: Infinity } as unknown as InternalSyncProps); // a test seed of the internal props
  const { actions } = store.getState();
  actions.selectCellAt({ row: 0, col: 0 });
  actions.extendToAt({ row: ROW_COUNT - 1, col: COLUMN_COUNT - 1 });
  return store;
}

let sink = 0;

describe("clipboard at 200k cells (20k rows x 10 columns)", () => {
  it("copies within a few plain joins of the same raw strings", () => {
    const store = makeStore();
    const raw = store.getState().data.map((row) => columns.map((column) => String((row as Row)[column.id])));
    const ratio = pairedMedian(
      () => {
        sink += raw.map((cells) => cells.join("\t")).join("\n").length;
        sink += raw.map((cells) => `<tr>${cells.map((cell) => `<td data-gridcn-raw="${cell}">${cell}</td>`).join("")}</tr>`).join("").length;
      },
      () => {
        const s = store.getState();
        const scope = resolveCopyScope(s)!;
        const { text } = serializeCells(copyCells(store, s, scope));
        sink += text.length;
      },
      (plainMs, copyMs) => copyMs / plainMs,
    );
    expect(sink).toBeGreaterThan(0);
    // Idle runs measured 7, 11 under coverage; a number formatter built per cell measured 48.
    expect(ratio, "copy / plain join").toBeLessThan(24);
  }, 30_000);

  it("pastes within a few same-run batch commits of the same writes", () => {
    const store = makeStore();
    const texts = [1, 2].map((salt) => makeRows(salt).map((row) => columns.map((column) => String(row[column.id])).join("\t")).join("\n"));
    const writes = makeRows(1).flatMap((row, r) => columns.map((column) => ({ viewRowIndex: r, columnId: column.id, value: row[column.id] })));
    let round = 0;
    const ratio = pairedMedian(
      () => {
        sink += parseClipboard({ text: texts[0]! }).length;
        sink += (computeRowEditsBatch(store.getState(), writes)?.nextData.length ?? 0);
      },
      () => {
        const s = store.getState();
        s.actions.selectCellAt({ row: 0, col: 0 });
        expect(pasteText(store.getState(), s.actions, texts[round++ % 2]!, undefined, store)).toBe(true);
      },
      (referenceMs, pasteMs) => pasteMs / referenceMs,
    );
    expect((store.getState().data[5] as Row)["c3"]).toMatch(/^text 5/);
    // Idle runs measured 2.7; a row id lookup by scan per pasted row measured 13.
    expect(ratio, "paste / parse and batch commit").toBeLessThan(6);
  }, 60_000);
});

describe("clipboard text without special characters", () => {
  it("serializes at a small part of the cost of text that needs escapes", () => {
    const plain = Array.from({ length: 5_000 }, (_, r) => Array.from({ length: COLUMN_COUNT }, (_, c) => `text ${r} ${c}`));
    const special = plain.map((row) => row.map((cell) => `<${cell}  &\t"\n`));
    const ratio = pairedMedian(
      () => (sink += serializeCells(special).html.length),
      () => (sink += serializeCells(plain).html.length),
      (specialMs, plainMs) => plainMs / specialMs,
      11,
    );
    // Idle runs measured 0.10; running every escape on every cell measured 0.30.
    expect(ratio, "plain / special").toBeLessThan(0.16);
  }, 30_000);
});
