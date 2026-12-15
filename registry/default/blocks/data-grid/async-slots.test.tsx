import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid, DataGridProvider, DataGridRoot, type ColumnDef, type DataGridApi } from "./data-grid";
import { textCellType } from "./cell-types/text";
import { pasteText } from "./clipboard/use-grid-clipboard";
import { resolveCopyScope, serializeCopyScope } from "./clipboard/copy-scope";
import { createDataGridStore } from "./store/create-store";
import { useDataGridRawStore } from "./store";
import type { DataGridStoreState, InternalSyncProps } from "./store/types";
import { generateFill } from "@/registry/default/blocks/data-grid-fill/generate-fill";
import { detectSeries } from "@/registry/default/blocks/data-grid-fill/detect-series";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { createGridQuery, type QueryExecutor } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query-sdk";
import { defineColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";

// The sync/async matrix: each slot runs once with a sync and once with an `async` function of the same body.
// A slot whose async outcome differs from its sync outcome is wrong with async, so it must warn or throw; any other slot must stay quiet.

type Row = { id: string; name: string; n: number; g: string };
const rows = (): Row[] => [
  { id: "b", name: "Bravo", n: 2, g: "x" },
  { id: "a", name: "Alpha", n: 1, g: "x" },
  { id: "c", name: "Charlie", n: 3, g: "y" },
];
const name: ColumnDef<Row, unknown> = { id: "name", header: "Name", accessorKey: "name" };
const columns: ColumnDef<Row, unknown>[] = [name, { id: "n", header: "N", accessorKey: "n", type: "number" }, { id: "g", header: "G", accessorKey: "g" }];
const withName = (patch: Record<string, unknown>): ColumnDef<Row, unknown>[] => [{ ...name, ...patch }, ...columns.slice(1)];
const textWith = (patch: Record<string, unknown>) => ({ columns: withName({ type: "probe" }), cellTypes: { text: textCellType, probe: { ...textCellType, ...patch } } });

const settle = () => new Promise<void>((resolve) => setTimeout(resolve));
const isThenable = (value: unknown) => typeof (value as { then?: unknown } | null)?.then === "function";
/** The same body as a plain or as an `async` function. */
const as = <A extends unknown[], R>(isAsync: boolean, fn: (...args: A) => R) => (isAsync ? async (...args: A) => fn(...args) : fn);

function grid(props: Record<string, unknown>) {
  const store = createDataGridStore({ data: rows(), columns, getRowId: (row: unknown) => (row as Row).id, ...props } as InternalSyncProps);
  const s = () => store.getState();
  return {
    store,
    s,
    actions: () => s().actions,
    names: () => s().data.map((row) => (isThenable(row) ? "<promise>" : isThenable((row as Row).name) ? "<promise>" : (row as Row).name)),
    order: () => s().viewIndex.map((index) => (s().data[index] as Row).id),
  };
}
const commitA = (g: ReturnType<typeof grid>, value = "X") => g.actions().commitCellValue({ rowId: "a", columnId: "name" }, value);

function provider(props: Record<string, unknown>) {
  let api: (() => DataGridStoreState) | null = null;
  function Probe() {
    const store = useDataGridRawStore();
    api = () => store.getState();
    return null;
  }
  render(
    <DataGridProvider data={rows()} columns={columns} getRowId={(row: Row) => row.id} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  return () => api!();
}

type Want = "warn" | "throw" | "none";
type Case = { slot: string; want: Want; run: (isAsync: boolean) => Promise<unknown> | unknown };

const columnCases: Case[] = [
  { slot: "validate", want: "warn", run: async (a) => { const g = grid({ columns: withName({ validate: as(a, () => null) }) }); commitA(g); await settle(); return g.names(); } },
  { slot: "readOnly", want: "warn", run: async (a) => { const g = grid({ columns: withName({ readOnly: as(a, () => false) }) }); commitA(g); await settle(); return g.names(); } },
  { slot: "accessorFn", want: "warn", run: (a) => { const g = grid({ columns: withName({ accessorKey: undefined, accessorFn: as(a, (row: Row) => row.name) }) }); g.actions().setSearchText("Alpha"); return g.s().searchMatches.length; } },
  { slot: "sortCompare", want: "warn", run: (a) => { const g = grid({ columns: withName({ sortCompare: as(a, (x: Row, y: Row) => y.name.localeCompare(x.name)) }) }); g.actions().setSortState([{ columnId: "name", direction: "asc" }]); return g.order(); } },
  { slot: "aggregate", want: "warn", run: (a) => { const g = grid({ columns: [name, { ...columns[1]!, aggregate: as(a, (values: readonly unknown[]) => values.length) }, columns[2]!] }); g.actions().setGroupBy(["g"]); return g.s().groupLayout!.rows.map((row) => (isThenable(row.aggregates["n"]) ? "<promise>" : row.aggregates["n"])); } },
  { slot: "setValue", want: "throw", run: async (a) => { const g = grid({ columns: withName({ setValue: as(a, (row: Row, value: unknown) => ({ ...row, name: value })) }) }); commitA(g); await settle(); return g.names(); } },
  { slot: "getRowId", want: "warn", run: async (a) => { const g = grid({ getRowId: as(a, (row: Row) => row.id) }); commitA(g); await settle(); return g.names(); } },
  { slot: "column filter.match", want: "warn", run: (a) => { const g = grid({ columns: withName({ filter: { match: as(a, (value: unknown) => String(value).startsWith("A")) } }) }); g.actions().setFilterState([{ columnId: "name", operator: "contains", value: "a" }]); return g.order(); } },
  { slot: "processCellForClipboard", want: "warn", run: (a) => { const g = grid({ processCellForClipboard: as(a, (value: unknown) => `<${String(value)}>`) }); g.actions().selectCellAt({ col: 0, row: 0 }); return serializeCopyScope(g.s(), resolveCopyScope(g.s())!); } },
  {
    slot: "renderCell",
    want: "warn",
    run: async (a) => {
      const view = render(<DataGrid aria-label="Rows" data={rows()} columns={withName({ renderCell: as(a, () => "drawn") })} getRowId={(row: Row) => row.id} />);
      await act(settle);
      const drawn = view.container.textContent?.includes("drawn");
      cleanup();
      return drawn;
    },
  },
];

const cellTypeCases: Case[] = [
  { slot: "clearValue", want: "throw", run: (a) => { const g = grid(textWith({ clearValue: as(a, () => "") })); g.actions().selectCellAt({ col: 0, row: 0 }); g.actions().deleteSelection(); return g.names(); } },
  { slot: "isEmpty", want: "warn", run: (a) => { const g = grid(textWith({ isEmpty: as(a, (value: unknown) => value === "Alpha") })); g.actions().setSortState([{ columnId: "name", direction: "asc" }]); return g.order(); } },
  { slot: "compare", want: "warn", run: (a) => { const g = grid(textWith({ compare: as(a, (x: unknown, y: unknown) => String(y).localeCompare(String(x))) })); g.actions().setSortState([{ columnId: "name", direction: "asc" }]); return g.order(); } },
  { slot: "filter.match", want: "warn", run: (a) => { const g = grid(textWith({ filter: { ...textCellType.filter, match: as(a, (value: unknown) => String(value).startsWith("A")) } })); g.actions().setFilterState([{ columnId: "name", operator: "contains", value: "a" }]); return g.order(); } },
  { slot: "toText", want: "warn", run: (a) => { const g = grid(textWith({ toText: as(a, (value: unknown) => String(value)) })); g.actions().selectCellAt({ col: 0, row: 0 }); return serializeCopyScope(g.s(), resolveCopyScope(g.s())!); } },
  { slot: "toSearchText", want: "warn", run: (a) => { const g = grid(textWith({ toSearchText: as(a, (value: unknown) => `zz${String(value)}`) })); g.actions().setSearchText("zzAlpha"); return g.s().searchMatches.length; } },
  { slot: "isEqual", want: "warn", run: (a) => { const g = grid(textWith({ isEqual: as(a, (x: unknown, y: unknown) => String(x).toLowerCase() === String(y).toLowerCase()) })); const before = g.s().data; commitA(g, "alpha"); return g.s().data === before; } },
  { slot: "cell type validate", want: "warn", run: async (a) => { const g = grid(textWith({ validate: as(a, () => null) })); commitA(g); await settle(); return g.names(); } },
];

const gateCases: Case[] = [
  { slot: "validateRow", want: "none", run: async (a) => { const g = grid({ validateRow: as(a, () => null) }); commitA(g); await settle(); return g.names(); } },
  { slot: "createRow", want: "none", run: async (a) => { const g = grid({ createRow: as(a, () => ({ id: "new", name: "New", n: 0, g: "x" })) }); g.actions().insertRowsAt(0, 1, "above"); await settle(); return g.order(); } },
  { slot: "duplicateRow", want: "none", run: async (a) => { const g = grid({ duplicateRow: as(a, (row: Row) => ({ ...row, id: `${row.id}2` })) }); g.actions().duplicateRows(["a"]); await settle(); return g.order(); } },
  { slot: "onBeforeDeleteRows", want: "none", run: async (a) => { const g = grid({ onBeforeDeleteRows: as(a, () => true) }); g.actions().deleteRows(["a"]); await settle(); return g.order(); } },
  { slot: "onSave", want: "none", run: async (a) => { const g = grid({ onSave: as(a, () => undefined) }); commitA(g); await settle(); return [g.names(), g.s().saveStatus]; } },
  { slot: "processPaste", want: "none", run: async (a) => { const g = grid({ processPaste: as(a, ({ cells }: { cells: string[][] }) => cells) }); g.actions().selectCellAt({ col: 0, row: 0 }); pasteText(g.s(), g.actions(), "X", undefined, g.store); await settle(); return g.names(); } },
  { slot: "processCellFromClipboard", want: "none", run: async (a) => { const g = grid({ processCellFromClipboard: as(a, (text: string) => text.toLowerCase()) }); g.actions().selectCellAt({ col: 0, row: 0 }); pasteText(g.s(), g.actions(), "X", undefined, g.store); await settle(); return g.names(); } },
  { slot: "onDataChange", want: "none", run: async (a) => { const seen: number[] = []; const g = grid({ onDataChange: as(a, (next: readonly Row[]) => void seen.push(next.length)) }); commitA(g); await settle(); return seen; } },
  { slot: "onSortStateChange", want: "none", run: async (a) => { const seen: number[] = []; const g = grid({ onSortStateChange: as(a, (next: readonly unknown[]) => void seen.push(next.length)) }); g.actions().setSortState([{ columnId: "name", direction: "asc" }]); await settle(); return seen; } },
];

const seedCases: Case[] = (
  [
    ["defaultSortState", [{ columnId: "name", direction: "asc" }], (s: DataGridStoreState) => s.sortState],
    ["defaultFilterState", [{ columnId: "name", operator: "contains", value: "a" }], (s: DataGridStoreState) => s.filterState.length],
    ["defaultSearchText", "Alpha", (s: DataGridStoreState) => s.searchText],
    ["defaultGroupBy", ["g"], (s: DataGridStoreState) => s.groupBy],
    ["defaultColumnLayout", { hidden: ["n"] }, (s: DataGridStoreState) => s.columnLayout.hidden],
  ] as const
).map(([slot, value, read]) => ({
  slot,
  want: "warn" as const,
  run: async (a: boolean) => {
    const state = provider({ [slot]: as(a, () => value) });
    await act(settle);
    const result = read(state());
    cleanup();
    return result;
  },
}));

const rootCases: Case[] = [
  {
    slot: "when",
    want: "warn",
    run: (a) => {
      const ref = createRef<DataGridApi<Row>>();
      const run = vi.fn();
      render(
        <DataGridProvider ref={ref} data={rows()} columns={columns} getRowId={(row: Row) => row.id} commands={{ undo: { run, when: as(a, () => false) as () => boolean } }}>
          <DataGridRoot aria-label="Rows" />
        </DataGridProvider>,
      );
      act(() => ref.current!.runShortcut("undo"));
      cleanup();
      return run.mock.calls.length;
    },
  },
];

const addOnCases: Case[] = [
  { slot: "detectSeries", want: "warn", run: (a) => generateFill([["1"], ["2"]], { x: 0, y: 2, width: 1, height: 2 }, "down", { detect: as(a, detectSeries) as typeof detectSeries }) },
  {
    slot: "refreshAfterSave",
    want: "warn",
    run: async (a) => {
      let commit!: () => void;
      let loadedRows!: () => number;
      const fetched = Promise.withResolvers<void>();
      const decided = Promise.withResolvers<void>();
      const fetchRows = vi.fn(async () => {
        fetched.resolve();
        return { rows: rows(), totalRowCount: 3 };
      });
      const policy = vi.fn(
        as(a, () => {
          decided.resolve();
          return false;
        }) as () => boolean,
      );
      function Edit() {
        const store = useDataGridRawStore();
        commit = () => store.getState().actions.commitCellValue({ rowId: "a", columnId: "name" }, "X");
        loadedRows = () => store.getState().data.length;
        return null;
      }
      function Server() {
        const server = useDataGridServerRows<Row>({ fetchRows, onSave: async () => {}, refreshAfterSave: policy, getRowId: (row) => row.id });
        return (
          <DataGridProvider {...server.providerProps} columns={columns}>
            <DataGridRoot aria-label="Rows" {...server.rootProps} />
            <Edit />
          </DataGridProvider>
        );
      }
      render(<Server />);
      // Await the fetch and the policy call themselves: a waitFor ran out of its 1 s in a loaded parallel run.
      await act(() => fetched.promise);
      await act(settle);
      expect(loadedRows()).toBe(3);
      act(() => commit());
      await act(() => decided.promise);
      await act(settle);
      cleanup();
      return fetchRows.mock.calls.length;
    },
  },
];

const queryColumns = defineColumnMap({ id: { type: "text", primaryKey: true }, name: { type: "text" }, tenant: { type: "text", serverOnly: true } });
const queryExecutor = { where: (plan: { where: unknown }) => plan.where } as unknown as QueryExecutor<unknown, unknown>;
const queryCases: Case[] = [
  {
    slot: "nativeValue",
    want: "throw",
    run: (a) => {
      const query = createGridQuery<Record<string, unknown>, never, unknown>({ columns: queryColumns, executor: { ...queryExecutor, nativeValue: as(a, (_column: unknown, value: unknown) => value) } });
      const values = query.validateChange({ ops: [{ type: "update", rowId: "1", row: {}, prev: {}, cells: [{ columnId: "name", value: "X", prev: "Y" }] }], source: "edit" }).updates[0]?.values;
      return Object.values(values ?? {}).map((value) => (isThenable(value) ? "<promise>" : value));
    },
  },
  {
    slot: "rowScope",
    want: "throw",
    run: (a) => {
      const query = createGridQuery<Record<string, unknown>, { tenant: string }, unknown>({ columns: queryColumns, executor: queryExecutor, rowScope: as(a, (context: { tenant: string }) => ({ tenant: context.tenant })) as never });
      return query.validateChange({ ops: [{ type: "update", rowId: "1", row: {}, prev: {}, cells: [{ columnId: "name", value: "X", prev: "Y" }] }], source: "edit" }, { context: { tenant: "t" } }).updates.length;
    },
  },
];

async function observe(run: () => Promise<unknown> | unknown): Promise<{ value: string; threw: boolean }> {
  try {
    return { value: JSON.stringify(await run()), threw: false };
  } catch (error) {
    return { value: `threw ${String(error)}`, threw: true };
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(["development", "production"])("a promise where the grid writes a plain value, in %s", (env) => {
  function quiet() {
    vi.stubEnv("NODE_ENV", env);
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    return async () => {
      await settle();
      process.off("unhandledRejection", onUnhandled);
      return [...reportError.mock.calls, ...error.mock.calls, ...warn.mock.calls, ...unhandled];
    };
  }
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["resolves", async (row: Row, value: unknown) => ({ ...row, name: value })],
    ["rejects", async () => Promise.reject(new Error("late"))],
  ])("setValue that %s: an edit and a paste of three cells each throw once, and the rows stay", async (_how, setValue) => {
    const others = quiet();
    const g = grid({ columns: withName({ setValue }) });
    const before = g.s().data;
    const refusal = '[data-grid] setValue of column "name" returned a promise, so the grid writes nothing. Return the new row synchronously, and save it in onSave.';
    expect(() => commitA(g)).toThrow(refusal);
    g.actions().selectCellAt({ col: 0, row: 0 });
    expect(() => pasteText(g.s(), g.actions(), "X\nY\nZ", undefined, g.store)).toThrow(refusal);
    expect(g.s().data).toBe(before);
    expect(await others()).toEqual([]);
  });

  function channels() {
    vi.stubEnv("NODE_ENV", env);
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    return async () => {
      await settle();
      await settle();
      process.off("unhandledRejection", onUnhandled);
      return { reported: reportError.mock.calls.map(([e]) => String(e)), consoleErrors: error.mock.calls.length, unhandled };
    };
  }
  const schema = { "~standard": { version: 1, vendor: "test", validate: async (value: unknown) => ({ value }) } };
  const select = (g: ReturnType<typeof grid>) => g.actions().selectCellAt({ col: 0, row: 0 });
  const paste = (g: ReturnType<typeof grid>) => {
    select(g);
    pasteText(g.s(), g.actions(), "X\nY\nZ", undefined, g.store);
  };
  it.each([
    ["a paste of three cells held by processCellFromClipboard", paste, { processCellFromClipboard: async (text: string) => text }, {}],
    ["a paste held by an async schema", paste, {}, { validate: schema }],
    ["a paste held by resolveTexts", paste, { cellTypes: { text: textCellType, probe: { ...textCellType, resolveTexts: async () => {} } } }, { type: "probe" }],
    ["commitCellValue held by an async schema", (g: ReturnType<typeof grid>) => void commitA(g), {}, { validate: schema }],
    ["an editor commit held by an async schema", (g: ReturnType<typeof grid>) => {
      g.actions().startEditing({ rowId: "a", columnId: "name" });
      g.actions().commitEditing("X");
    }, {}, { validate: schema }],
    ["a Delete held by an async schema", (g: ReturnType<typeof grid>) => {
      g.actions().selectAll();
      g.actions().deleteSelection();
    }, {}, { validate: schema }],
    ["updateCells held by an async schema", (g: ReturnType<typeof grid>) => void g.actions().updateCells([{ rowId: "a", columnId: "name", value: "X" }], { source: "edit" }), {}, { validate: schema }],
  ])("setValue on %s: reportError gets the refusal once, nothing stays unhandled, and the rows and gates stay clear", async (_path, write, props, column) => {
    const done = channels();
    const g = grid({ ...props, columns: withName({ setValue: async (row: Row) => row, ...column }) });
    const before = g.s().data;
    write(g);
    const { reported, consoleErrors, unhandled } = await done();
    expect(g.s().data).toBe(before);
    expect({ unhandled, consoleErrors, reported: reported.length }).toEqual({ unhandled: [], consoleErrors: 0, reported: 1 });
    expect(reported[0]).toContain('setValue of column "name" returned a promise');
    expect([...g.s().gatesPending]).toEqual([]);
  });

  it("updateCells held by an async schema settles as a dropped write after the refusal", async () => {
    const done = channels();
    const g = grid({ columns: withName({ setValue: async (row: Row) => row, validate: schema }) });
    const verdict = g.actions().updateCells([{ rowId: "a", columnId: "name", value: "X" }], { source: "edit" });
    await expect(verdict.settled).resolves.toEqual({ applied: 0, skipped: [], pending: false });
    expect((await done()).reported).toHaveLength(1);
  });

  it("a Delete clears column A while a column outside the selection or a read-only one in it has an async clearValue, as in 2.1", async () => {
    const done = channels();
    const asyncType = { ...textCellType, clearValue: async () => "" };
    const g = grid({ columns: [name, { ...columns[2]!, type: "late" }, { id: "locked", header: "Locked", accessorKey: "g", type: "late", readOnly: true }], cellTypes: { text: textCellType, late: asyncType } });
    select(g);
    g.actions().deleteSelection();
    expect(g.names()[0]).toBe("");
    g.actions().selectCellAt({ col: 2, row: 1 });
    expect(() => g.actions().deleteSelection()).not.toThrow();
    expect((await done()).unhandled).toEqual([]);
  });


  it("clearValue: Delete over a range throws once, and the rows stay", async () => {
    const others = quiet();
    const g = grid(textWith({ clearValue: async () => "" }));
    const before = g.s().data;
    g.actions().selectAll();
    expect(() => g.actions().deleteSelection()).toThrow('[data-grid] clearValue of cell type "probe" returned a promise, so the grid clears nothing. Return the empty value synchronously.');
    expect(g.s().data).toBe(before);
    expect(await others()).toEqual([]);
  });
});

describe("a function seed that returns a promise", () => {
  it.each(["defaultColumnLayout", "defaultPivot"])("%s keeps the first state, and a rejection goes to reportError once", async (seed) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const plain = provider({});
    const first = { pivot: plain().pivot, layout: plain().columnLayout };
    cleanup();
    const down = new Error("storage gone");
    const state = provider({ groupBy: ["g"], [seed]: () => Promise.reject(down) });
    await act(settle);
    await settle();
    process.off("unhandledRejection", onUnhandled);
    expect({ pivot: state().pivot, layout: state().columnLayout }).toEqual(first);
    expect({ reported: reportError.mock.calls, unhandled }).toEqual({ reported: [[down]], unhandled: [] });
  });
});

describe("a foreign thenable is a plain value, and its then never runs", () => {
  // oxlint-disable-next-line unicorn/no-thenable -- a lazy thenable, like a query builder fragment
  const lazy = () => ({ then: vi.fn(), sql: "now()" });
  it("setValue and clearValue write it as the value", () => {
    const fromSet = lazy();
    const g = grid({ columns: withName({ setValue: (row: Row) => ({ ...row, name: fromSet }) }) });
    commitA(g);
    expect(g.s().data.find((row) => (row as Row).id === "a")).toMatchObject({ name: fromSet });
    const fromClear = lazy();
    const h = grid(textWith({ clearValue: () => fromClear }));
    h.actions().selectCellAt({ col: 0, row: 0 });
    h.actions().deleteSelection();
    expect((h.s().data[0] as Row).name).toBe(fromClear);
    expect([fromSet.then, fromClear.then].map((then) => then.mock.calls.length)).toEqual([0, 0]);
  });

  it("a function seed returns it untouched", async () => {
    const seeded = lazy();
    provider({ defaultSearchText: () => seeded });
    await act(settle);
    expect(seeded.then).not.toHaveBeenCalled();
  });
});

describe("sync and async consumer functions", () => {
  it.each([...columnCases, ...cellTypeCases, ...gateCases, ...seedCases, ...rootCases, ...addOnCases, ...queryCases])("$slot: $want", async ({ slot, want, run }) => {
    vi.stubGlobal("reportError", vi.fn());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sync = await observe(() => run(false));
    expect(sync.threw, sync.value).toBe(false);
    warn.mockClear();
    const async = await observe(() => run(true));
    const warned = warn.mock.calls.some(([text]) => String(text).includes(slot.split(" ").pop()!) && /promise|async/i.test(String(text)));
    const wrong = async.value !== sync.value;
    const observed: Want = warned ? "warn" : async.threw ? "throw" : "none";
    expect({ wrong, observed }).toEqual({ wrong: want !== "none", observed: want });
  });
});
