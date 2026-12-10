import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cellTypes, DataGridProvider, DataGridRoot, type AnyColumnDef, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { displayText, setFilterValuesOf, UnparseableTextError, type DataGridStoreState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridRawStore } from "@/registry/default/blocks/data-grid/store";
import { groupKeyOf } from "@/registry/default/blocks/data-grid/store/group-state";
import { isCounted } from "@/registry/default/blocks/data-grid/aggregate";
import { pasteText } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { emptySelection } from "@/registry/default/blocks/data-grid/selection/selection-ops";
import { useDataGridHistory, type UseDataGridHistoryResult } from "@/registry/default/blocks/data-grid-history/use-data-grid-history";
import { generateFill } from "@/registry/default/blocks/data-grid-fill/fill";
import { planReplace, type ReplaceState } from "@/registry/default/blocks/data-grid-find-replace/plan-replace";
import { exportGrid } from "@/registry/default/blocks/data-grid-io/export-grid";
import { parseImportFile } from "@/registry/default/blocks/data-grid-io/parse-import-file";
import { buildImportedRows } from "@/registry/default/blocks/data-grid-io/build-imported-rows";
import { distinctColumnValues } from "@/registry/default/blocks/data-grid-toolbar/distinct-values";
import { parseFilterState, serializeFilterState } from "@/registry/default/blocks/data-grid-url-state/filter-param";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { multiSelectCellType } from "../multi-select-cell-type";
import { canonicalValues, labelOf, withChoices, withValue, type MultiSelectOptions, type MultiSelectValue } from "../multi-select-model";

type Row = { id: string; tags: MultiSelectValue };

const options: MultiSelectOptions = {
  choices: ["Bug", { value: "ui", label: "UI", color: "var(--chart-2)" }, { value: "quote", label: 'Say "hi", now' }, { value: "pad", label: " padded " }, { value: "docs", label: "Docs" }],
};
const type = multiSelectCellType;
const anyType = type as unknown as CellType;
const allTypes = { ...cellTypes, multiSelect: anyType } as Record<string, CellType>;
const columns: readonly AnyColumnDef[] = [{ id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options }];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("multiSelect text form", () => {
  it("round-trips labels with a comma, a quote, and outer spaces", () => {
    const value = ["Bug", "ui", "quote", "pad"];
    const text = type.toText(value, options);
    expect(text).toBe('Bug, UI, "Say ""hi"", now", " padded "');
    expect(type.fromText(text, options)).toEqual(value);
    expect(type.toSearchText?.(value, options)).toBe(text);
  });

  it("rejects the whole cell when one entry is not a choice, and writes an unknown stored value as its raw text", () => {
    expect(() => type.fromText("Bug, nope", options)).toThrow(UnparseableTextError);
    expect(type.toText(["Bug", "legacy, old"], options)).toBe('Bug, "legacy, old"');
  });

  it("resolves by value, then by label in any letter case, drops repeats, and stores choice order", () => {
    expect(type.fromText("docs, UI, bug, ui, Bug", options)).toEqual(["Bug", "ui", "docs"]);
  });

  it("reads blank text as the frozen empty list", () => {
    const empty = type.fromText("  ", options);
    expect(empty).toEqual([]);
    expect(Object.isFrozen(empty)).toBe(true);
    expect(type.clearValue()).toBe(empty);
    expect(type.fromText(" , ,", options)).toBe(empty);
  });

  it("bounds the text at 10,000 characters and 1,000 entries, and rejects a broken quote", () => {
    expect(() => type.fromText(`Bug, ${"x".repeat(10_000)}`, options)).toThrow(UnparseableTextError);
    expect(() => type.fromText(Array.from({ length: 1_001 }, () => "Bug").join(","), options)).toThrow(UnparseableTextError);
    expect(type.fromText(Array.from({ length: 1_000 }, () => "Bug").join(","), options)).toEqual(["Bug"]);
    expect(() => type.fromText('"Bug', options)).toThrow(UnparseableTextError);
    expect(() => type.fromText('"Bug" x, UI', options)).toThrow(UnparseableTextError);
  });

  it("reads null, a non-array, and non-string entries without throwing", () => {
    for (const raw of [null, undefined, "Bug", { length: 1 }]) {
      expect(type.toText(raw as never, options)).toBe("");
      expect(type.isEmpty(raw as never)).toBe(true);
    }
    expect(type.toText([7] as never, options)).toBe("7");
  });
});

describe("multiSelect text form with colliding labels", () => {
  const colliding: MultiSelectOptions = {
    choices: [
      { value: "a", label: "b" },
      "b",
      { value: "x1", label: "Open" },
      { value: "x2", label: "Open" },
      "Bug",
      "bug",
      { value: "e", label: "" },
      { value: "", label: "None" },
      { value: "q", label: 'Say "hi", now' },
      { value: "ui", label: "UI" },
      "Docs",
    ],
  };
  const allValues = ["a", "b", "x1", "x2", "Bug", "bug", "e", "", "q", "ui", "Docs"];

  it("reads back every value alone and all values together", () => {
    for (const value of allValues) expect(type.fromText(type.toText([value], colliding), colliding), JSON.stringify(value)).toEqual([value]);
    expect(type.fromText(type.toText(allValues, colliding), colliding)).toEqual(allValues);
  });

  it("writes the raw value where the label reads back to another choice or is empty", () => {
    expect(type.toText(["a", "x2", "e", "Docs"], colliding)).toBe("a, x2, e, Docs");
    expect(type.toText(["x1", "Bug", "bug"], colliding)).toBe("Open, Bug, bug");
  });

  it("shows the labels in the display text of group rows and print, also where toText writes a value", () => {
    expect(displayText(type, ["a", "x2", "q", "ui"], colliding)).toBe('b, Open, Say "hi", now, UI');
    expect(displayText(type, ["legacy"], colliding)).toBe("legacy");
    expect(displayText(type, [], colliding)).toBe("");
  });

  it("keeps an empty-string value that has an empty label", () => {
    const blank: MultiSelectOptions = { choices: [{ value: "", label: "" }, "z"] };
    expect(type.toText(["", "z"], blank)).toBe('"", z');
    expect(type.fromText(type.toText(["", "z"], blank), blank)).toEqual(["", "z"]);
  });

  it("find and replace keeps the other values of the cell", () => {
    const choices: MultiSelectOptions = { choices: [{ value: "a", label: "b" }, "b", { value: "ui", label: "UI" }, "Docs"] };
    const rows: Row[] = [{ id: "1", tags: ["a", "Docs"] }];
    const tagColumns = [{ id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options: choices } as AnyColumnDef];
    const state: ReplaceState = { data: rows, viewIndex: [0], visibleColumns: tagColumns, cellTypes: allTypes, getRowId: (row) => (row as Row).id, selection: emptySelection() };
    expect(planReplace(state, "Docs", "UI", {}).patches).toEqual([{ rowId: "1", columnId: "tags", value: ["a", "ui"] }]);
  });

  it("CSV export and import keep colliding and quoted labels", async () => {
    let blob: Blob | undefined;
    vi.stubGlobal("URL", { ...URL, createObjectURL: (b: Blob) => ((blob = b), "blob:x"), revokeObjectURL: vi.fn() });
    const rows: Row[] = [{ id: "1", tags: ["a", "x2", "q"] }, { id: "2", tags: ["", "bug", "e"] }];
    const tagColumns = [{ id: "id", header: "Id", accessorKey: "id" } as AnyColumnDef, { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", options: colliding } as AnyColumnDef];
    const state = { data: rows, visibleColumns: tagColumns, viewIndex: [0, 1], cellTypes: allTypes, sortState: [], filterState: [], searchText: "" } as unknown as DataGridStoreState;
    await exportGrid(state, { format: "csv" });
    const parsed = await parseImportFile(new File([blob!], "x.csv"));
    const built = await buildImportedRows<Row>({
      dataRows: parsed.rows.slice(1),
      mapping: [{ importColumnIndex: 0, gridColumnId: "id" }, { importColumnIndex: 1, gridColumnId: "tags" }],
      columns: tagColumns as never,
      cellTypes: allTypes as never,
      createRow: (index) => ({ id: String(index), tags: [] }),
    });
    expect(built.rows.map((row) => row.tags)).toEqual([["a", "x2", "q"], ["bug", "e", ""]]);
  });
});

describe("multiSelect equality, sort, and filter", () => {
  it("isEqual compares the entries in order", () => {
    expect(type.isEqual?.(["Bug", "ui"], ["Bug", "ui"])).toBe(true);
    expect(type.isEqual?.([], null as never)).toBe(true);
    expect(type.isEqual?.(["Bug", "ui"], ["ui", "Bug"])).toBe(false);
    expect(type.isEqual?.(["Bug"], ["Bug", "ui"])).toBe(false);
  });

  it("sorts entry by entry on the label rank, unknown values after known ones, the shorter list first on a tie", () => {
    const lists: MultiSelectValue[] = [["zzz"], ["ui"], ["Bug", "ui"], ["Bug"], ["docs"], ["aaa"]];
    const sorted = [...lists].sort((a, b) => type.compare!(a, b, options));
    expect(sorted).toEqual([["Bug"], ["Bug", "ui"], ["docs"], ["ui"], ["aaa"], ["zzz"]]);
  });

  it("sorts 100k rows within 80x a plain rank sort of their first entries", { timeout: 30_000 }, () => {
    const pool: MultiSelectValue[] = [["Bug"], ["Bug", "ui"], ["docs", "pad"], ["ui"], [], ["quote", "docs"], ["legacy"]];
    const values = Array.from({ length: 100_000 }, (_, i) => pool[(i * 7919) % pool.length]!);
    const rank = new Map(["Bug", "ui", "quote", "pad", "docs"].map((value, i) => [value, i]));
    const firsts = values.map((list) => rank.get(list[0] ?? "") ?? rank.size);
    const ratio = pairedMedian(
      () => firsts.map((_, i) => i).sort((a, b) => firsts[a]! - firsts[b]!),
      () => values.map((_, i) => i).sort((a, b) => type.compare!(values[a]!, values[b]!, options)),
      (plainMs, multiMs) => multiMs / plainMs,
      3,
    );
    // Measured 20 to 29, 29 to 47 under coverage and load; a choice index rebuilt per compare measured 110 to 146.
    expect(ratio).toBeLessThan(80);
  });

  it("matches isAnyOf and isNoneOf on any stored value in any letter case, and a blank entry on an empty cell", () => {
    const match = type.filter!.match!;
    const spec = (operator: "isAnyOf" | "isNoneOf" | "empty" | "notEmpty", value?: unknown) => ({ columnId: "tags", operator, value }) as never;
    expect(match(["Bug", "ui"], spec("isAnyOf", ["UI"]))).toBe(true);
    expect(match(["Bug"], spec("isAnyOf", ["ui", "docs"]))).toBe(false);
    expect(match([], spec("isAnyOf", ["", "ui"]))).toBe(true);
    expect(match([], spec("isAnyOf", ["ui"]))).toBe(false);
    expect(match(["Bug"], spec("isAnyOf", "Bug"))).toBe(false);
    expect(match(["Bug", "ui"], spec("isNoneOf", ["ui"]))).toBe(false);
    expect(match(["Bug"], spec("isNoneOf", ["ui"]))).toBe(true);
    expect(match(null, spec("isNoneOf", [""]))).toBe(false);
    expect(match(null, spec("empty"))).toBe(true);
    expect(match(["Bug"], spec("notEmpty"))).toBe(true);
    expect(type.filter?.operators).toEqual(["isAnyOf", "isNoneOf", "empty", "notEmpty"]);
  });

  it("lists one set value per stored value with its label", () => {
    expect(type.filter?.setValues?.(["Bug", "ui", "legacy"], options)).toEqual([{ value: "Bug", label: "Bug" }, { value: "ui", label: "UI" }, { value: "legacy", label: "legacy" }]);
  });
});

describe("multiSelect in the grid pipelines", () => {
  const data: Row[] = [
    { id: "1", tags: ["Bug", "ui"] },
    { id: "2", tags: ["ui"] },
    { id: "3", tags: [] },
    { id: "4", tags: ["Bug", "docs"] },
  ];

  it("counts each tag of the header filter once per row, with a Blanks entry", () => {
    const state = { data, columns, cellTypes: allTypes, filterState: [] } as never;
    const counts = distinctColumnValues(state, "tags").values.map((v) => [v.key, v.label, v.count]);
    expect(counts).toEqual([["", "", 1], ["bug", "Bug", 2], ["docs", "Docs", 1], ["ui", "UI", 2]]);
  });

  it("groups by the whole list, puts an empty list into the empty group, and count skips it", () => {
    expect(data.map((row) => groupKeyOf(row.tags))).toEqual(["Bug,ui", "ui", null, "Bug,docs"]);
    expect(data.filter((row) => isCounted(row.tags))).toHaveLength(3);
  });

  it("a restored URL filter keeps choice values and drops unknown ones", () => {
    const raw = serializeFilterState([{ columnId: "tags", operator: "isAnyOf", value: ["ui", "nope", "docs"] }]);
    const onUnknownChoices = vi.fn();
    const choiceValues = setFilterValuesOf({ columns, data, cellTypes: allTypes, filterMode: "client" });
    const restored = parseFilterState(raw, { choiceValues, onUnknownChoices });
    expect(restored).toEqual([expect.objectContaining({ columnId: "tags", operator: "isAnyOf", value: ["ui", "docs"] })]);
    expect(onUnknownChoices).toHaveBeenCalledWith("tags", 1);
  });

  it("fills a copy of the source tags", () => {
    const source = [[type.toText(["Bug", "ui"], options)]];
    const filled = generateFill(source, { x: 0, y: 1, width: 1, height: 2 }, "down");
    expect(filled.flat().map((text) => type.fromText(text, options))).toEqual([["Bug", "ui"], ["Bug", "ui"]]);
  });

  it("find and replace swaps one label for another and keeps choice order", () => {
    const state: ReplaceState = { data, viewIndex: data.map((_, i) => i), visibleColumns: columns, cellTypes: allTypes, getRowId: (row) => (row as Row).id, selection: emptySelection() };
    const plan = planReplace(state, "UI", "Docs", {});
    expect(plan.patches).toEqual([
      { rowId: "1", columnId: "tags", value: ["Bug", "docs"] },
      { rowId: "2", columnId: "tags", value: ["docs"] },
    ]);
  });

  const exportColumns = [{ id: "id", header: "Id", accessorKey: "id" } as AnyColumnDef, ...columns];

  async function exported(format: "csv" | "xlsx"): Promise<string[][]> {
    let blob: Blob | undefined;
    vi.stubGlobal("URL", { ...URL, createObjectURL: (b: Blob) => ((blob = b), "blob:x"), revokeObjectURL: vi.fn() });
    const state = { data, visibleColumns: exportColumns, viewIndex: data.map((_, i) => i), cellTypes: allTypes, sortState: [], filterState: [], searchText: "" } as unknown as DataGridStoreState;
    await exportGrid(state, { format });
    return (await parseImportFile(new File([blob!], `x.${format}`))).rows;
  }

  it("exports CSV text that imports back to the same values", async () => {
    const rows = await exported("csv");
    expect(rows[1]).toEqual(["1", "Bug, UI"]);
    const built = await buildImportedRows<Row>({
      dataRows: rows.slice(1),
      mapping: [{ importColumnIndex: 0, gridColumnId: "id" }, { importColumnIndex: 1, gridColumnId: "tags" }],
      columns: exportColumns as never,
      cellTypes: allTypes as never,
      createRow: (index) => ({ id: String(index), tags: [] }),
    });
    expect(built.rows.map((row) => row.tags)).toEqual(data.map((row) => row.tags));
  });

  it("exports XLSX cells as text", async () => {
    expect((await exported("xlsx")).slice(1).map((row) => row[1] ?? "")).toEqual(["Bug, UI", "UI", "", "Bug, Docs"]);
  });
});

describe("multiSelect writes", () => {
  function setup() {
    const onDataChange = vi.fn();
    let store!: ReturnType<typeof useDataGridRawStore>;
    let history!: UseDataGridHistoryResult<Row>;
    function Capture() {
      store = useDataGridRawStore();
      return null;
    }
    function Harness() {
      history = useDataGridHistory<Row>();
      return (
        <DataGridProvider data={[{ id: "1", tags: ["Bug", "ui"] }]} columns={columns as readonly ColumnDef<Row, unknown>[]} getRowId={(row) => row.id} cellTypes={{ multiSelect: type }} plugins={[history.plugin]} onDataChange={onDataChange}>
          <DataGridRoot>
            <Capture />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Harness />);
    act(() => store.getState().actions.selectCellAt({ row: 0, col: 0 }));
    return { onDataChange, store: () => store, history: () => history };
  }

  it("a paste of the same tags is a no-op: no onDataChange, no history entry", () => {
    const grid = setup();
    act(() => pasteText(grid.store().getState(), grid.store().getState().actions, "ui, BUG"));
    expect(grid.onDataChange).not.toHaveBeenCalled();
    expect(grid.history().canUndo).toBe(false);
  });

  it("a paste of other tags calls onDataChange with the array in choice order", () => {
    const grid = setup();
    act(() => pasteText(grid.store().getState(), grid.store().getState().actions, "docs, bug"));
    expect(grid.onDataChange).toHaveBeenCalledTimes(1);
    expect((grid.onDataChange.mock.calls[0]![0] as Row[])[0]!.tags).toEqual(["Bug", "docs"]);
  });
});

describe("multiSelect created choices", () => {
  it("a created choice sorts after the known choices, shows its label, and gives way to the app's own choice", () => {
    const local = withChoices(options, [{ value: "ops", label: "Ops" }, { value: "docs", label: "Local docs" }]);
    expect(canonicalValues(["ops", "docs", "Bug"], local)).toEqual(["Bug", "docs", "ops"]);
    expect(labelOf("ops", local)).toBe("Ops");
    expect(labelOf("docs", local)).toBe("Docs");
    expect(withChoices(options, [])).toBe(options);
  });

  it("withValue adds one value at its choice position and leaves the order and repeats of the others", () => {
    expect(withValue(["docs", "Bug"], "ui", options)).toEqual(["ui", "docs", "Bug"]);
    expect(withValue(["Bug", "Bug", "legacy"], "docs", options)).toEqual(["Bug", "Bug", "docs", "legacy"]);
    expect(withValue(["Bug"], "new", options)).toEqual(["Bug", "new"]);
  });

  it("paste of an unknown entry stays rejected and never calls onCreateChoice", () => {
    const onCreateChoice = vi.fn(() => ({ value: "ops", label: "Ops" }));
    expect(() => type.fromText("Bug, Ops", { ...options, onCreateChoice })).toThrow(UnparseableTextError);
    expect(onCreateChoice).not.toHaveBeenCalled();
  });
});
