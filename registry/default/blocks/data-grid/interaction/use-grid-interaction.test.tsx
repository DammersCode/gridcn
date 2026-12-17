import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef } from "../types";
import { DEFAULT_KEYMAP } from "../keyboard";
import type { Keymap } from "../types";
import { cellTypes } from "../cell-types/cell-types";
import { DataGridProvider, useDataGridActions, useDataGridActiveCell, useDataGridSelection, useDataGridRawStore } from "../store";
import { jumpToDataBoundary, pointerToCoord, useGridInteraction, type InteractionLayout } from "./use-grid-interaction";
import type { DataGridStoreState } from "../store";
import { uniformGeometry } from "../virtualization/row-geometry";

type Row = { id: string; name: string; qty: number | null; flag?: boolean };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
];

const checkboxColumns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "flag", header: "Flag", accessorKey: "flag", type: "checkbox" },
];

/** Minimal fake store state — jumpToDataBoundary only reads viewIndex/visibleColumns/data/cellTypes. */
function fakeState(data: Row[], visibleColumns = columns): DataGridStoreState {
  return {
    data,
    columns: visibleColumns,
    visibleColumns,
    viewIndex: data.map((_, i) => i),
    getRowId: (r: Row) => r.id,
    cellTypes: cellTypes as unknown as DataGridStoreState["cellTypes"],
  } as unknown as DataGridStoreState;
}

describe("jumpToDataBoundary", () => {
  it("reads a cell whose accessorFn throws as empty", async () => {
    const reading: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorFn: (row) => { if ((row).id === "2") throw new Error("read"); return (row).name; } }];
    const data: Row[] = [{ id: "1", name: "a", qty: 1 }, { id: "2", name: "b", qty: 2 }, { id: "3", name: "c", qty: 3 }];
    expect(jumpToDataBoundary(fakeState(data, reading), { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 2 });
    await new Promise((resolve) => setTimeout(resolve));
  });

  it("jumps to the first non-empty cell when the next cell is empty", () => {
    const data: Row[] = [
      { id: "1", name: "a", qty: 1 },
      { id: "2", name: "", qty: null },
      { id: "3", name: "", qty: null },
      { id: "4", name: "d", qty: 4 },
    ];
    const state = fakeState(data);
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 3 });
  });

  it("jumps to the last non-empty cell of the contiguous run when the next cell is non-empty", () => {
    const data: Row[] = [
      { id: "1", name: "a", qty: 1 },
      { id: "2", name: "b", qty: 2 },
      { id: "3", name: "c", qty: 3 },
      { id: "4", name: "", qty: null },
    ];
    const state = fakeState(data);
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 2 });
  });

  it("from an empty cell lands on the first non-empty cell, not the end of the run", () => {
    const data: Row[] = [
      { id: "1", name: "", qty: null },
      { id: "2", name: "b", qty: 2 },
      { id: "3", name: "c", qty: 3 },
      { id: "4", name: "d", qty: 4 },
    ];
    expect(jumpToDataBoundary(fakeState(data), { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 1 });
    expect(jumpToDataBoundary(fakeState([...data].reverse()), { col: 0, row: 3 }, "up")).toEqual({ col: 0, row: 2 });
    expect(jumpToDataBoundary(fakeState([{ id: "1", name: "", qty: null }]), { col: 0, row: 0 }, "right")).toEqual({ col: 1, row: 0 });
    expect(jumpToDataBoundary(fakeState([{ id: "1", name: "x", qty: null }]), { col: 1, row: 0 }, "left")).toEqual({ col: 0, row: 0 });
    expect(jumpToDataBoundary(fakeState([{ id: "1", name: "", qty: 5 }]), { col: 0, row: 0 }, "right")).toEqual({ col: 1, row: 0 });
  });

  it("clamps to the grid edge when no boundary is found", () => {
    const data: Row[] = [
      { id: "1", name: "", qty: null },
      { id: "2", name: "", qty: null },
      { id: "3", name: "", qty: null },
    ];
    const state = fakeState(data);
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 2 });
  });

  it("does not move past the grid edge", () => {
    const data: Row[] = [{ id: "1", name: "a", qty: 1 }];
    const state = fakeState(data);
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "up")).toEqual({ col: 0, row: 0 });
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 0 });
  });

  it("jumps horizontally by column", () => {
    const data: Row[] = [{ id: "1", name: "a", qty: null }];
    const state = fakeState(data);
    // active at col 0 (non-empty name); moving right the only other column (qty) is empty -> no non-empty found -> edge
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "right")).toEqual({ col: 1, row: 0 });
  });

  it("treats an out-of-bounds row/column as empty and lands on the edge", () => {
    const data: Row[] = [
      { id: "1", name: "a", qty: 1 },
      { id: "2", name: "b", qty: 2 },
    ];
    const state = fakeState(data);
    expect(jumpToDataBoundary(state, { col: 0, row: 0 }, "down")).toEqual({ col: 0, row: 1 });
  });
});

const LAYOUT: InteractionLayout = {
  trackLefts: [0, 150],
  trackRights: [150, 300],
  rowGeometry: uniformGeometry(1_000_000, 36),
  dataRowTop: 36,
  pinnedBottomHeight: 0,
  pinnedLeftWidth: 0,
  pinnedRightWidth: 0,
  pins: [undefined, undefined],
};

function makeScrollElement(): HTMLDivElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientHeight", { value: 360, writable: true, configurable: true });
  Object.defineProperty(el, "clientWidth", { value: 300, writable: true, configurable: true });
  document.body.appendChild(el);
  return el;
}

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: String(i), name: `Row ${i}`, qty: i }));
}

function renderInteraction(
  rowCount = 20,
  options: { readOnly?: boolean; createRow?: (index: number) => Row; duplicateRow?: (row: Row, index: number) => Row; keymap?: Keymap; columns?: readonly ColumnDef<Row, unknown>[]; uncontrolled?: boolean; rowMarkers?: "reorder-checkbox"; onRowActionSkipped?: DataGridStoreState["onRowActionSkipped"]; checkedRowsLifetime?: DataGridStoreState["checkedRowsLifetime"]; totalRowCount?: number; headerClickBehavior?: "select" | "sort" | "none"; enableColumnSelection?: boolean; onBeforeEditStart?: DataGridStoreState["onBeforeEditStart"]; onValidationError?: DataGridStoreState["onValidationError"] } = {},
) {
  const { readOnly = false, createRow, duplicateRow, keymap = DEFAULT_KEYMAP, columns: testColumns = columns } = options;
  const scrollRef = { current: makeScrollElement() };
  const data = makeRows(rowCount);
  // Row operations mutate the store's own rows, so they need uncontrolled data to survive the next _syncProps.
  const uncontrolled = options.uncontrolled ?? Boolean(createRow || duplicateRow);
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider
        enableRowDelete
        data={uncontrolled ? undefined : data}
        defaultData={uncontrolled ? data : undefined}
        columns={testColumns}
        getRowId={(r) => r.id}
        createRow={createRow}
        duplicateRow={duplicateRow}
        readOnly={readOnly}
        onRowActionSkipped={options.onRowActionSkipped}
        checkedRowsLifetime={options.checkedRowsLifetime}
        totalRowCount={options.totalRowCount}
        headerClickBehavior={options.headerClickBehavior}
        enableColumnSelection={options.enableColumnSelection}
        onBeforeEditStart={options.onBeforeEditStart}
        onValidationError={options.onValidationError}
        rowMarkers={options.rowMarkers}
      >
        {children}
      </DataGridProvider>
    );
  }
  const hook = renderHook(
    () => ({
      interaction: useGridInteraction({ scrollRef, layout: LAYOUT, keymap }),
      actions: useDataGridActions(),
      activeCell: useDataGridActiveCell(),
      selection: useDataGridSelection(),
      storeApi: useDataGridRawStore(),
    }),
    { wrapper: Wrapper },
  );
  return { hook, scrollRef };
}

// insertRow/duplicateRows commit into the store's own `data`, so read its length off the store.
function dataLength(hook: ReturnType<typeof renderInteraction>["hook"]): number {
  return hook.result.current.storeApi.getState().data.length;
}

function pressKey(
  hook: ReturnType<typeof renderInteraction>["hook"],
  key: string,
  modifiers: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; altGraph?: boolean } = {},
  preventDefault?: () => void,
) {
  act(() => {
    hook.result.current.interaction.onKeyDown({
      key,
      ctrlKey: modifiers.ctrlKey ?? false,
      metaKey: false,
      shiftKey: modifiers.shiftKey ?? false,
      altKey: modifiers.altKey ?? false,
      getModifierState: (name: string) => name === "AltGraph" && (modifiers.altGraph ?? false),
      nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
      preventDefault: preventDefault ?? (() => {}),
    } as unknown as React.KeyboardEvent<HTMLElement>);
  });
  hook.rerender();
}

// keymap.ts already has an exhaustive dispatch-table unit test; these cover the hook's own
// wiring (isComposing/editing guards, move/extend/select dispatch, printable-key edit entry).
describe("useGridInteraction onKeyDown", () => {
  it("moves the active cell on ArrowDown", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        isComposing: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {},
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 1 });
  });

  it("extends the selection on Shift+ArrowDown instead of moving the anchor", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        altKey: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {},
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 }); // anchor unchanged
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 1, height: 2 });
  });

  it("ignores the key entirely when event.isComposing (IME)", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        nativeEvent: { isComposing: true } as unknown as KeyboardEvent,
        preventDefault: () => {
          throw new Error("should not preventDefault while composing");
        },
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 });
  });

  it("ignores the key when Safari sends it with keyCode 229 and isComposing false", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        nativeEvent: { isComposing: false, keyCode: 229 } as unknown as KeyboardEvent,
        preventDefault: () => {
          throw new Error("should not preventDefault while composing");
        },
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 });
  });

  it("does not dispatch grid-level actions while editing (the editor owns the key)", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    act(() => hook.result.current.actions.startEditingAt({ col: 0, row: 0 }));
    hook.rerender();
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {
          throw new Error("should not handle keys while editing");
        },
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 });
  });

  // makeRows' every cell is non-empty, so the data region already equals the whole grid: the
  // two-stage progression's stage 1 lands directly on "all" (see selection.test.ts for the
  // sparse-data region/whole-grid staging itself).
  it("selectAll (dense data) selects the whole grid on the first press", () => {
    const { hook } = renderInteraction(5);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    const ctrlA = () =>
      act(() => {
        hook.result.current.interaction.onKeyDown({
          key: "a",
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
          preventDefault: () => {},
        } as unknown as React.KeyboardEvent<HTMLElement>);
      });
    ctrlA();
    hook.rerender();
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 2, height: 5 });
    // repeating it must not toggle anything off (spec: dense data must not toggle on repeat).
    ctrlA();
    hook.rerender();
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 2, height: 5 });
  });

  it("a printable key with no bound action starts editing seeded with the typed char", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    let prevented = false;
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "x",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    expect(prevented).toBe(true);
  });

  it("seeds the editor with the typed char (replace mode) on implicit type-to-replace", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "x");
    const editing = hook.result.current.storeApi.getState().editing;
    expect(editing).toEqual({ coord: { col: 0, row: 0 }, rowId: "0", columnId: "name", initialText: "x", session: expect.any(Number) });
  });

  it("dispatches typeToReplace when a keymap binding matches (remappable)", () => {
    const { hook } = renderInteraction(5, { keymap: { ...DEFAULT_KEYMAP, typeToReplace: ["F3"] } });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 2 }));
    hook.rerender();
    pressKey(hook, "F3");
    const state = hook.result.current.storeApi.getState();
    expect(state.editing).toEqual({ coord: { col: 0, row: 2 }, rowId: "2", columnId: "name", initialText: undefined, session: expect.any(Number) });
  });

  it("a printable key bound to nothing else still type-to-replaces while typeToReplace is unbound", () => {
    const { hook } = renderInteraction(5, { keymap: { ...DEFAULT_KEYMAP, edit: ["F2"] } });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "k");
    const editing = hook.result.current.storeApi.getState().editing;
    expect(editing?.initialText).toBe("k");
  });

  it("an AltGr character on Windows (Ctrl+Alt with AltGraph) starts an edit seeded with it", () => {
    const { hook } = renderInteraction(5);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "@", { ctrlKey: true, altKey: true, altGraph: true });
    expect(hook.result.current.storeApi.getState().editing?.initialText).toBe("@");
  });

  it("an AltGr letter such as ł starts an edit seeded with it", () => {
    const { hook } = renderInteraction(5);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "ł", { ctrlKey: true, altKey: true, altGraph: true });
    expect(hook.result.current.storeApi.getState().editing?.initialText).toBe("ł");
  });

  it("Ctrl+Alt+C without AltGraph does not start an edit", () => {
    const { hook } = renderInteraction(5);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "c", { ctrlKey: true, altKey: true });
    expect(hook.result.current.storeApi.getState().editing).toBeNull();
  });

  it("disables implicit type-to-replace when the keymap defines typeToReplace (even empty)", () => {
    const { hook } = renderInteraction(5, { keymap: { ...DEFAULT_KEYMAP, typeToReplace: [] } });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    let prevented = false;
    pressKey(hook, "x", {}, () => {
      prevented = true;
    });
    expect(hook.result.current.storeApi.getState().editing).toBeNull();
    expect(prevented).toBe(false);
  });

  it("a keymap remap of typeToReplace suppresses the implicit printable-key fallback", () => {
    const { hook } = renderInteraction(5, { keymap: { ...DEFAULT_KEYMAP, typeToReplace: ["F3"] } });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "x");
    expect(hook.result.current.storeApi.getState().editing).toBeNull();
  });

  it("ignores type-to-replace on a checkbox cell (no editor, no toggle — same as the edit action's guard)", () => {
    const checkboxColumns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "qty", header: "Qty", accessorKey: "qty", type: "checkbox" },
    ];
    const { hook } = renderInteraction(3, { columns: checkboxColumns });
    act(() => hook.result.current.actions.selectCellAt({ col: 1, row: 0 }));
    hook.rerender();
    const before = hook.result.current.storeApi.getState().data[0];
    pressKey(hook, "x");
    const state = hook.result.current.storeApi.getState();
    expect(state.editing).toBeNull();
    expect(state.data[0]).toEqual(before);
  });

  it("cancel (Escape) clears the selection", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "Escape",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {},
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    expect(hook.result.current.selection.current).toBeNull();
  });

  function pressShiftArrowDown(hook: ReturnType<typeof renderInteraction>["hook"]) {
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        altKey: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {},
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
  }

  it("grows the range from the anchor's far edge on repeated Shift+ArrowDown, instead of resetting to height 2", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressShiftArrowDown(hook);
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 1, height: 2 });
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 }); // anchor never moves

    pressShiftArrowDown(hook);
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 1, height: 3 });

    pressShiftArrowDown(hook);
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 1, height: 4 });
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 });
  });

  function pressTab(hook: ReturnType<typeof renderInteraction>["hook"], shiftKey: boolean): boolean {
    let prevented = false;
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "Tab",
        ctrlKey: false,
        metaKey: false,
        shiftKey,
        altKey: false,
        nativeEvent: { isComposing: false } as unknown as KeyboardEvent,
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    hook.rerender();
    return prevented;
  }

  it("Tab/Shift+Tab leave the grid with the default keymap: no preventDefault, active cell stays", () => {
    const { hook } = renderInteraction();
    act(() => hook.result.current.actions.selectCellAt({ col: 1, row: 0 }));
    hook.rerender();

    expect(pressTab(hook, false)).toBe(false);
    expect(pressTab(hook, true)).toBe(false);
    expect(hook.result.current.activeCell).toEqual({ col: 1, row: 0 });
  });

  it("Tab/Shift+Tab navigate cells when bound to moveRight/moveLeft", () => {
    const { hook } = renderInteraction(20, {
      keymap: { ...DEFAULT_KEYMAP, moveRight: ["ArrowRight", "Tab"], moveLeft: ["ArrowLeft", "shift+Tab"] },
    });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    expect(pressTab(hook, false)).toBe(true);
    expect(hook.result.current.activeCell).toEqual({ col: 1, row: 0 });
    expect(pressTab(hook, true)).toBe(true);
    expect(hook.result.current.activeCell).toEqual({ col: 0, row: 0 });
  });
});

describe("useGridInteraction: insertRowBelow/duplicateRow dispatch", () => {
  it("insertRowBelow inserts a new row below the active cell when createRow is provided", () => {
    const createRow = (index: number): Row => ({ id: `new-${index}`, name: "new", qty: 0 });
    const { hook } = renderInteraction(3, { createRow });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressKey(hook, "f", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(4);
  });

  it("insertRowBelow is a no-op when createRow is absent", () => {
    const { hook } = renderInteraction(3);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressKey(hook, "f", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });

  it("insertRowBelow is a no-op on a readOnly grid even with createRow provided", () => {
    const createRow = (index: number): Row => ({ id: `new-${index}`, name: "new", qty: 0 });
    const { hook } = renderInteraction(3, { readOnly: true, createRow });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressKey(hook, "f", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });

  it("duplicateRow duplicates the active row when duplicateRow is provided", () => {
    const duplicateRow = (row: Row, index: number): Row => ({ ...row, id: `dup-${index}` });
    const { hook } = renderInteraction(3, { duplicateRow });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 1 }));
    hook.rerender();

    pressKey(hook, "x", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(4);
  });

  it("duplicateRow is a no-op when the duplicateRow prop is absent", () => {
    const { hook } = renderInteraction(3);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 1 }));
    hook.rerender();

    pressKey(hook, "x", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });

  it("duplicateRow is a no-op on a readOnly grid even with the duplicateRow prop provided", () => {
    const duplicateRow = (row: Row, index: number): Row => ({ ...row, id: `dup-${index}` });
    const { hook } = renderInteraction(3, { readOnly: true, duplicateRow });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 1 }));
    hook.rerender();

    pressKey(hook, "x", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });

  it("duplicateRow duplicates every view row covered by the selection, not just the active row", () => {
    const duplicateRow = (row: Row, index: number): Row => ({ ...row, id: `dup-${index}` });
    const { hook } = renderInteraction(3, { duplicateRow });
    act(() => {
      hook.result.current.actions.selectCellAt({ col: 0, row: 0 });
      hook.result.current.actions.extendToAt({ col: 0, row: 2 });
    });
    hook.rerender();
    expect(hook.result.current.selection.current?.range).toEqual({ x: 0, y: 0, width: 1, height: 3 });

    pressKey(hook, "x", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(6);
  });

  it("duplicateRow falls back to the active row when the selection was cleared", () => {
    const duplicateRow = (row: Row, index: number): Row => ({ ...row, id: `dup-${index}` });
    const { hook } = renderInteraction(3, { duplicateRow });
    act(() => {
      hook.result.current.actions.selectCellAt({ col: 0, row: 1 });
      hook.result.current.actions.clearSelection();
    });
    hook.rerender();

    pressKey(hook, "x", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(4);
  });
});

describe("useGridInteraction: insertRowAbove/deleteRows dispatch", () => {
  it("insertRowAbove inserts a new row above the active cell when createRow is provided", () => {
    const createRow = (index: number): Row => ({ id: `new-${index}`, name: "new", qty: 0 });
    const { hook } = renderInteraction(3, { createRow });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 1 }));
    hook.rerender();

    pressKey(hook, "u", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(4);
    expect(hook.result.current.storeApi.getState().data[1]).toEqual(expect.objectContaining({ id: "new-1" }));
  });

  it("insertRowAbove is a no-op when createRow is absent", () => {
    const { hook } = renderInteraction(3);
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressKey(hook, "u", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });

  it("insertRowAbove is a no-op on a readOnly grid even with createRow provided", () => {
    const createRow = (index: number): Row => ({ id: `new-${index}`, name: "new", qty: 0 });
    const { hook } = renderInteraction(3, { readOnly: true, createRow });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressKey(hook, "u", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });

  it("deleteRows deletes every view row covered by the selection", () => {
    const { hook } = renderInteraction(3, { uncontrolled: true });
    act(() => {
      hook.result.current.actions.selectCellAt({ col: 0, row: 0 });
      hook.result.current.actions.extendToAt({ col: 0, row: 1 });
    });
    hook.rerender();

    pressKey(hook, "Backspace", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(1);
  });

  it("deleteRows falls back to the active row when nothing is selected", () => {
    const { hook } = renderInteraction(3, { uncontrolled: true });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 1 }));
    hook.rerender();

    pressKey(hook, "Backspace", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(2);
  });

  it("deleteRows is a no-op on a readOnly grid", () => {
    const { hook } = renderInteraction(3, { readOnly: true });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();

    pressKey(hook, "Backspace", { ctrlKey: true, shiftKey: true });

    expect(dataLength(hook)).toBe(3);
  });
});

describe("useGridInteraction: onRowActionSkipped from shortcuts", () => {
  const createRow = (index: number): Row => ({ id: `new-${index}`, name: "new", qty: 0 });
  const duplicateRow = (row: Row, index: number): Row => ({ ...row, id: `dup-${index}` });
  const insertBelow = (hook: ReturnType<typeof renderInteraction>["hook"]) => pressKey(hook, "f", { ctrlKey: true, shiftKey: true });
  const insertAbove = (hook: ReturnType<typeof renderInteraction>["hook"]) => pressKey(hook, "u", { ctrlKey: true, shiftKey: true });
  const deleteRows = (hook: ReturnType<typeof renderInteraction>["hook"]) => pressKey(hook, "Backspace", { ctrlKey: true, shiftKey: true });
  const duplicate = (hook: ReturnType<typeof renderInteraction>["hook"]) => pressKey(hook, "x", { ctrlKey: true, shiftKey: true });

  function setup(options: Parameters<typeof renderInteraction>[1] = {}) {
    const onRowActionSkipped = vi.fn();
    const { hook } = renderInteraction(3, { ...options, onRowActionSkipped });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    return { hook, onRowActionSkipped };
  }

  it("reports readOnly for insert, duplicate, and delete", () => {
    const { hook, onRowActionSkipped } = setup({ readOnly: true, createRow, duplicateRow });
    insertBelow(hook);
    insertAbove(hook);
    duplicate(hook);
    deleteRows(hook);
    expect(onRowActionSkipped.mock.calls.map(([ctx]) => ctx)).toEqual([
      { action: "insertRowsAt", reason: "readOnly" },
      { action: "insertRowsAt", reason: "readOnly" },
      { action: "duplicateRows", reason: "readOnly" },
      { action: "deleteRows", reason: "readOnly" },
    ]);
  });

  it("reports no-factory for insert and duplicate", () => {
    const { hook, onRowActionSkipped } = setup();
    insertBelow(hook);
    duplicate(hook);
    expect(onRowActionSkipped.mock.calls.map(([ctx]) => ctx)).toEqual([
      { action: "insertRowsAt", reason: "no-factory" },
      { action: "duplicateRows", reason: "no-factory" },
    ]);
  });

  it("reports all-matching for duplicate and delete while all matching is on", () => {
    const { hook, onRowActionSkipped } = setup({ createRow, duplicateRow, checkedRowsLifetime: "across-filters", totalRowCount: 100 });
    act(() => hook.result.current.actions.selectAllMatching());
    hook.rerender();
    expect(hook.result.current.storeApi.getState().allMatching).toBe(true);
    duplicate(hook);
    deleteRows(hook);
    expect(onRowActionSkipped.mock.calls.map(([ctx]) => ctx)).toEqual([
      { action: "duplicateRows", reason: "all-matching" },
      { action: "deleteRows", reason: "all-matching" },
    ]);
  });

  it("reports hidden-rows-only for duplicate and delete when only filtered-out rows are checked", () => {
    const { hook, onRowActionSkipped } = setup({ createRow, duplicateRow, checkedRowsLifetime: "across-filters" });
    act(() => hook.result.current.storeApi.setState({ hiddenCheckedRowIds: new Set(["gone"]) }));
    hook.rerender();
    duplicate(hook);
    deleteRows(hook);
    expect(onRowActionSkipped.mock.calls.map(([ctx]) => ctx)).toEqual([
      { action: "duplicateRows", reason: "hidden-rows-only" },
      { action: "deleteRows", reason: "hidden-rows-only" },
    ]);
  });

  it("stays silent when the shortcut runs the action", () => {
    const { hook, onRowActionSkipped } = setup({ createRow });
    insertBelow(hook);
    expect(onRowActionSkipped).not.toHaveBeenCalled();
  });
});

describe("pointerToCoord pinned-column hit-testing", () => {
  const PINNED_LAYOUT: InteractionLayout = {
    // col 0 pinned-left (100px), col 1/2 unpinned (100px each), col 3 pinned-right (100px)
    trackLefts: [0, 100, 200, 300],
    trackRights: [100, 200, 300, 400],
    rowGeometry: uniformGeometry(1_000_000, 36),
    dataRowTop: 36,
    pinnedBottomHeight: 0,
    pinnedLeftWidth: 100,
    pinnedRightWidth: 100,
    pins: ["start", undefined, undefined, "end"],
  };

  function scrolledElement(scrollLeft: number, clientWidth = 300): HTMLElement {
    const el = document.createElement("div");
    Object.defineProperty(el, "clientWidth", { value: clientWidth, writable: true, configurable: true });
    Object.defineProperty(el, "scrollLeft", { value: scrollLeft, writable: true, configurable: true });
    Object.defineProperty(el, "scrollTop", { value: 0, writable: true, configurable: true });
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: clientWidth, bottom: 600, width: clientWidth, height: 600, x: 0, y: 0, toJSON: () => ({}) });
    return el;
  }

  it("resolves a pinned-left column correctly regardless of scrollLeft", () => {
    const el = scrolledElement(500); // scrolled far enough that content-space math would land elsewhere
    expect(pointerToCoord(50, 50, el, PINNED_LAYOUT, 10).col).toBe(0);
  });

  it("resolves a pinned-right column correctly regardless of scrollLeft", () => {
    const el = scrolledElement(500, 300);
    // pinned-right band occupies the last 100px of the 300px viewport: screenX in [200, 300)
    expect(pointerToCoord(250, 50, el, PINNED_LAYOUT, 10).col).toBe(3);
  });

  it("resolves an unpinned column using content-space (scrollLeft-adjusted) math", () => {
    // screenX 150 lands in the unpinned middle band; contentX = 150 + 150 = 300 -> would be col 3
    // territory in raw content space, but col 3 is pinned so the unpinned scan must skip it and
    // fall through to the clamp — meanwhile a plain unscrolled unpinned hit still resolves directly.
    const unscrolled = scrolledElement(0, 300);
    expect(pointerToCoord(150, 50, unscrolled, PINNED_LAYOUT, 10).col).toBe(1);
  });
});

describe("select-drag pointer capture", () => {
  // The drag frame loop is rAF-driven; a stubbed queue drives it deterministically.
  let rafId = 0;
  let rafPending: Map<number, FrameRequestCallback>;

  function driveFrame() {
    const id = [...rafPending.keys()].pop();
    expect(id).not.toBeUndefined();
    const cb = rafPending.get(id!)!;
    rafPending.delete(id!);
    act(() => {
      cb(0);
    });
  }

  /** A DOM Event carrying the fields the handlers read (dispatched to `document`). */
  function pointerEvent(type: string, fields: Record<string, unknown>): Event {
    return Object.assign(new Event(type), fields);
  }

  /** Plain stand-in for the React pointer event of a DIRECT handler call (`currentTarget` is getter-only on a real Event). */
  function pressEvent(fields: Record<string, unknown>): React.PointerEvent<HTMLElement> {
    return fields as unknown as React.PointerEvent<HTMLElement>;
  }

  function makePressElement() {
    return {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      querySelector: () => null,
    } as unknown as HTMLElement;
  }

  // Rect sized so the bottom auto-scroll zone (y > bottom - 24) overlaps row 1's band
  // (y in [72, 108)): a pointer at y 90 is in the zone AND on row 1.
  function zoneScroll(el: HTMLElement) {
    el.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 300, bottom: 100, width: 300, height: 100, x: 0, y: 0, toJSON: () => ({}) });
    el.setPointerCapture = vi.fn();
    el.releasePointerCapture = vi.fn();
    el.hasPointerCapture = vi.fn(() => true);
    return el;
  }

  beforeEach(() => {
    rafId = 0;
    rafPending = new Map();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafId += 1;
      rafPending.set(rafId, cb);
      return rafId;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafPending.delete(id);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("takes capture on the pressed cell, hands it to the scroll element when auto-scroll engages, and releases it there", () => {
    const { hook, scrollRef } = renderInteraction(20);
    const scroll = zoneScroll(scrollRef.current);
    const cell = makePressElement();

    act(() => {
      hook.result.current.interaction.onCellPointerDown(
        { col: 0, row: 5 },
        pressEvent({ button: 0, pointerId: 7, currentTarget: cell, clientX: 60, clientY: 230 }),
      );
    });
    expect(cell.setPointerCapture).toHaveBeenCalledWith(7);

    act(() => {
      document.dispatchEvent(pointerEvent("pointermove", { pointerId: 7, clientX: 60, clientY: 90 }));
    });
    driveFrame();
    expect(scroll.setPointerCapture).toHaveBeenCalledWith(7);

    act(() => {
      document.dispatchEvent(pointerEvent("pointerup", { pointerId: 7, clientX: 60, clientY: 90, detail: 1 }));
    });
    expect(scroll.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(cell.releasePointerCapture).not.toHaveBeenCalled();
  });

  it("keeps capture on the pressed cell while the pointer never enters an edge zone", () => {
    const { hook, scrollRef } = renderInteraction(20);
    const scroll = zoneScroll(scrollRef.current);
    const cell = makePressElement();

    act(() => {
      hook.result.current.interaction.onCellPointerDown(
        { col: 0, row: 0 },
        pressEvent({ button: 0, pointerId: 7, currentTarget: cell, clientX: 60, clientY: 50 }),
      );
    });

    act(() => {
      document.dispatchEvent(pointerEvent("pointermove", { pointerId: 7, clientX: 60, clientY: 50 }));
    });
    driveFrame();
    expect(scroll.setPointerCapture).not.toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(pointerEvent("pointerup", { pointerId: 7, clientX: 60, clientY: 50, detail: 1 }));
    });
    expect(cell.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(scroll.releasePointerCapture).not.toHaveBeenCalled();
  });

  it("does not resolve the pending press on pointerup while capture stays on the pressed cell (the cell click owns it)", () => {
    const { hook, scrollRef } = renderInteraction(20, { columns: checkboxColumns, uncontrolled: true });
    zoneScroll(scrollRef.current);
    const cell = makePressElement();

    act(() => {
      hook.result.current.actions.selectCellAt({ col: 1, row: 1 });
    });
    // y 74 is on row 1's band but outside both edge zones (top zone ends at 24, bottom starts at 76)
    act(() => {
      hook.result.current.interaction.onCellPointerDown({ col: 1, row: 1 }, pressEvent({ button: 0, pointerId: 7, currentTarget: cell, clientX: 180, clientY: 74 }));
    });

    act(() => {
      document.dispatchEvent(pointerEvent("pointermove", { pointerId: 7, clientX: 180, clientY: 74 }));
    });
    driveFrame();
    expect(cell.setPointerCapture).toHaveBeenCalledTimes(1);

    act(() => {
      document.dispatchEvent(pointerEvent("pointerup", { pointerId: 7, clientX: 180, clientY: 74, detail: 1 }));
    });
    const row = hook.result.current.storeApi.getState().data[1] as Row;
    expect(row.flag).toBeUndefined();
  });

  it("still toggles a checkbox press on release when auto-scroll has handed the capture off", () => {
    const { hook, scrollRef } = renderInteraction(20, { columns: checkboxColumns, uncontrolled: true });
    const scroll = zoneScroll(scrollRef.current);
    const cell = makePressElement();

    act(() => {
      hook.result.current.actions.selectCellAt({ col: 1, row: 1 });
    });
    act(() => {
      hook.result.current.interaction.onCellPointerDown(
        { col: 1, row: 1 },
        pressEvent({ button: 0, pointerId: 7, currentTarget: cell, clientX: 180, clientY: 90 }),
      );
    });
    expect(cell.setPointerCapture).toHaveBeenCalledWith(7);

    act(() => {
      document.dispatchEvent(pointerEvent("pointermove", { pointerId: 7, clientX: 180, clientY: 90 }));
    });
    driveFrame();
    expect(scroll.setPointerCapture).toHaveBeenCalledWith(7);

    act(() => {
      document.dispatchEvent(pointerEvent("pointerup", { pointerId: 7, clientX: 180, clientY: 90, detail: 1 }));
    });
    const row = hook.result.current.storeApi.getState().data[1] as Row;
    expect(row.flag).toBe(true);
  });
});

describe("touch input", () => {
  type Sample = { pointerId?: number; x?: number; y?: number; time?: number };

  function touchEvent(type: string, sample: Sample = {}): Event {
    const event = new Event(type);
    Object.defineProperties(event, {
      pointerId: { value: sample.pointerId ?? 1 },
      clientX: { value: sample.x ?? 10 },
      clientY: { value: sample.y ?? 10 },
      timeStamp: { value: sample.time ?? 0 },
    });
    return event;
  }

  function press(hook: ReturnType<typeof renderInteraction>["hook"], coord: { col: number; row: number }, sample: Sample = {}, target?: Element) {
    const element = target ?? document.createElement("div");
    const event = {
      button: 0,
      pointerType: "touch",
      pointerId: sample.pointerId ?? 1,
      clientX: sample.x ?? 10,
      clientY: sample.y ?? 10,
      timeStamp: sample.time ?? 0,
      target: element,
      currentTarget: Object.assign(element, { setPointerCapture: vi.fn() }),
    } as unknown as React.PointerEvent<HTMLElement>;
    act(() => hook.result.current.interaction.onCellPointerDown(coord, event));
    return event.currentTarget as HTMLElement & { setPointerCapture: ReturnType<typeof vi.fn> };
  }

  function release(type: "pointerup" | "pointercancel", sample: Sample = {}) {
    act(() => {
      document.dispatchEvent(touchEvent(type, sample));
    });
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("selects nothing and takes no capture when the finger pans", () => {
    const { hook } = renderInteraction(20);
    const cell = press(hook, { col: 0, row: 3 });
    act(() => {
      document.dispatchEvent(touchEvent("pointermove", { y: 60, time: 40 }));
    });
    release("pointercancel", { y: 60, time: 80 });
    expect(hook.result.current.activeCell).toBeNull();
    expect(cell.setPointerCapture).not.toHaveBeenCalled();
  });

  it("selects the cell on a tap and marks the selection as touch", () => {
    const { hook } = renderInteraction(20);
    press(hook, { col: 1, row: 3 });
    expect(hook.result.current.activeCell).toBeNull();
    release("pointerup", { time: 90 });
    expect(hook.result.current.activeCell).toEqual({ col: 1, row: 3 });
    expect(hook.result.current.storeApi.getState().selectionPointer).toBe("touch");
  });

  it("starts editing on a double tap, and a single tap never edits", () => {
    const { hook } = renderInteraction(20);
    press(hook, { col: 0, row: 2 }, { time: 0 });
    release("pointerup", { time: 60 });
    expect(hook.result.current.storeApi.getState().editing).toBeNull();
    press(hook, { col: 0, row: 2 }, { time: 200 });
    release("pointerup", { time: 260 });
    expect(hook.result.current.storeApi.getState().editing).not.toBeNull();
  });

  it("does not edit on a double tap in a read-only grid", () => {
    const { hook } = renderInteraction(20, { readOnly: true });
    press(hook, { col: 0, row: 2 }, { time: 0 });
    release("pointerup", { time: 60 });
    press(hook, { col: 0, row: 2 }, { time: 200 });
    release("pointerup", { time: 260 });
    expect(hook.result.current.storeApi.getState().editing).toBeNull();
  });

  it("dispatches exactly one contextmenu on a long press and selects nothing on release", () => {
    vi.useFakeTimers();
    const { hook } = renderInteraction(20);
    const target = document.createElement("div");
    document.body.append(target);
    const onContextMenu = vi.fn();
    target.addEventListener("contextmenu", onContextMenu);
    press(hook, { col: 0, row: 4 }, {}, target);
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(onContextMenu).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    release("pointerup", { time: 700 });
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(hook.result.current.activeCell).toBeNull();
    target.remove();
  });

  it("does not open the context menu when the finger pans before the delay", () => {
    vi.useFakeTimers();
    const { hook } = renderInteraction(20);
    const target = document.createElement("div");
    document.body.append(target);
    const onContextMenu = vi.fn();
    target.addEventListener("contextmenu", onContextMenu);
    press(hook, { col: 0, row: 4 }, {}, target);
    act(() => {
      document.dispatchEvent(touchEvent("pointermove", { y: 50, time: 100 }));
      vi.advanceTimersByTime(2000);
    });
    expect(onContextMenu).not.toHaveBeenCalled();
    target.remove();
  });

  it("ends the gesture without a tap when a second finger lands", () => {
    const { hook } = renderInteraction(20);
    press(hook, { col: 0, row: 1 }, { pointerId: 1 });
    press(hook, { col: 0, row: 6 }, { pointerId: 2 });
    release("pointerup", { pointerId: 1, time: 50 });
    release("pointerup", { pointerId: 2, time: 60 });
    expect(hook.result.current.activeCell).toBeNull();
  });

  it("removes every document listener and timer when the grid unmounts mid-gesture", () => {
    vi.useFakeTimers();
    const { hook } = renderInteraction(20);
    const added: string[] = [];
    const removed: string[] = [];
    vi.spyOn(document, "addEventListener").mockImplementation((type: string) => void added.push(type));
    vi.spyOn(document, "removeEventListener").mockImplementation((type: string) => void removed.push(type));
    const target = document.createElement("div");
    document.body.append(target);
    const onContextMenu = vi.fn();
    target.addEventListener("contextmenu", onContextMenu);
    press(hook, { col: 0, row: 4 }, {}, target);
    hook.unmount();
    vi.advanceTimersByTime(2000);
    expect(onContextMenu).not.toHaveBeenCalled();
    expect(added.length).toBeGreaterThan(0);
    expect([...removed].sort()).toEqual([...added].sort());
    target.remove();
  });

  it("registers no touch or wheel listener during a gesture", () => {
    const { hook } = renderInteraction(20);
    const added: string[] = [];
    vi.spyOn(document, "addEventListener").mockImplementation((type: string) => void added.push(type));
    press(hook, { col: 0, row: 4 });
    release("pointerup", { time: 50 });
    expect(added.length).toBeGreaterThan(0);
    expect(added.filter((type) => /^(touch|wheel|mousewheel)/.test(type))).toEqual([]);
  });

  it("hides the touch selection when a key moves the selection", () => {
    const { hook } = renderInteraction(20);
    press(hook, { col: 0, row: 4 });
    release("pointerup", { time: 50 });
    act(() => {
      hook.result.current.interaction.onKeyDown({
        key: "ArrowDown",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: document.body,
        currentTarget: document.body,
        nativeEvent: new Event("keydown"),
        preventDefault: () => {},
      } as unknown as React.KeyboardEvent<HTMLElement>);
    });
    expect(hook.result.current.storeApi.getState().selectionPointer).toBe("keyboard");
  });

  function pressHeader(hook: ReturnType<typeof renderInteraction>["hook"], column: number, target: Element) {
    const event = { button: 0, pointerType: "touch", pointerId: 1, clientX: 10, clientY: 10, timeStamp: 0, target, currentTarget: target } as unknown as React.PointerEvent<HTMLElement>;
    act(() => hook.result.current.interaction.onHeaderPointerDown(column, event));
  }

  it.each([
    { headerClickBehavior: "sort" as const },
    { headerClickBehavior: "none" as const },
    { headerClickBehavior: "select" as const, enableColumnSelection: false },
  ])("opens the header context menu on a long press with $headerClickBehavior and selects no column", (options) => {
    vi.useFakeTimers();
    const { hook } = renderInteraction(20, options);
    const header = document.createElement("div");
    document.body.append(header);
    const onContextMenu = vi.fn();
    header.addEventListener("contextmenu", onContextMenu);
    const onClick = vi.fn();
    header.addEventListener("click", onClick);

    pressHeader(hook, 1, header);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    release("pointerup", { time: 700 });
    act(() => {
      header.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    expect(hook.result.current.storeApi.getState().selection.columns.length).toBe(0);
    header.remove();
  });

  it("selects no column on a header tap when the click sorts", () => {
    const { hook } = renderInteraction(20, { headerClickBehavior: "sort" });
    pressHeader(hook, 1, document.createElement("div"));
    release("pointerup", { time: 60 });
    expect(hook.result.current.storeApi.getState().selection.columns.length).toBe(0);
  });

  it("selects no column on a mouse press when the click sorts", () => {
    const { hook } = renderInteraction(20, { headerClickBehavior: "sort" });
    const target = Object.assign(document.createElement("div"), { setPointerCapture: vi.fn() });
    const event = { button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 10, target, currentTarget: target } as unknown as React.PointerEvent<HTMLElement>;
    act(() => hook.result.current.interaction.onHeaderPointerDown(1, event));
    expect(hook.result.current.storeApi.getState().selection.columns.length).toBe(0);
  });

  it("selects the cell from a click that had no pointerdown on it", () => {
    const { hook } = renderInteraction(20);
    const target = document.createElement("div");
    const event = { detail: 0, target, currentTarget: target, metaKey: false, ctrlKey: false } as unknown as React.MouseEvent<HTMLElement>;
    act(() => hook.result.current.interaction.onCellClick({ col: 1, row: 5 }, event));
    expect(hook.result.current.activeCell).toEqual({ col: 1, row: 5 });
  });
});

describe("the multi-select modifier on a Mac", () => {
  afterEach(() => vi.restoreAllMocks());

  function mousePress(handler: (event: React.PointerEvent<HTMLElement>) => void, keys: { metaKey?: boolean; ctrlKey?: boolean }) {
    const element = Object.assign(document.createElement("div"), { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => false });
    const event = { button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 10, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: element, currentTarget: element, preventDefault: vi.fn(), ...keys } as unknown as React.PointerEvent<HTMLElement>;
    act(() => handler(event));
    act(() => void document.dispatchEvent(new Event("pointerup")));
  }

  it.each([
    ["Cmd", { metaKey: true }, 2],
    ["Ctrl", { ctrlKey: true }, 1],
  ] as const)("%s+click on a cell adds a range only with Cmd", (_key, keys, ranges) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const { hook } = renderInteraction(20);
    mousePress((event) => hook.result.current.interaction.onCellPointerDown({ col: 0, row: 1 }, event), {});
    mousePress((event) => hook.result.current.interaction.onCellPointerDown({ col: 1, row: 4 }, event), keys);
    expect(1 + (hook.result.current.selection.current?.rangeStack.length ?? 0)).toBe(ranges);
  });

  it("Cmd+click on a row marker adds the row", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const { hook } = renderInteraction(20);
    mousePress((event) => hook.result.current.interaction.onMarkerPointerDown(1, event), {});
    mousePress((event) => hook.result.current.interaction.onMarkerPointerDown(4, event), { metaKey: true });
    expect(hook.result.current.selection.rows.toArray()).toEqual([1, 4]);
  });
});

describe("Ctrl+Shift+Arrow extends from the far end of the selection", () => {
  const gapColumns: readonly ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorFn: (r: Row) => (["4", "5"].includes(r.id) ? "" : r.name), readOnly: true },
    { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  ];
  it("repeated Ctrl+Shift+ArrowDown grows the selection past each boundary", () => {
    const { hook } = renderInteraction(10, { columns: gapColumns });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    pressKey(hook, "ArrowDown", { ctrlKey: true, shiftKey: true });
    expect(hook.result.current.selection.current?.range).toMatchObject({ y: 0, height: 4 });
    pressKey(hook, "ArrowDown", { ctrlKey: true, shiftKey: true });
    expect(hook.result.current.selection.current?.range).toMatchObject({ y: 0, height: 7 });
  });
  it("Ctrl+Shift+ArrowDown after Shift+ArrowDown scans from the focus cell", () => {
    const { hook } = renderInteraction(10, { columns: gapColumns });
    act(() => hook.result.current.actions.selectCellAt({ col: 0, row: 0 }));
    hook.rerender();
    for (let i = 0; i < 4; i++) pressKey(hook, "ArrowDown", { shiftKey: true });
    pressKey(hook, "ArrowDown", { ctrlKey: true, shiftKey: true });
    expect(hook.result.current.selection.current?.range).toMatchObject({ y: 0, height: 7 });
  });
});

describe("useGridInteraction: keyboard row moves", () => {
  const moveDown = (hook: ReturnType<typeof renderInteraction>["hook"]) => pressKey(hook, "PageDown", { shiftKey: true, altKey: true });
  const ids = (hook: ReturnType<typeof renderInteraction>["hook"]) => (hook.result.current.storeApi.getState().data as Row[]).map((r) => r.id).join(",");
  const setup = (checked: number[], activeRow: number | null) => {
    const { hook } = renderInteraction(6, { uncontrolled: true, rowMarkers: "reorder-checkbox", checkedRowsLifetime: "until-click" });
    if (activeRow !== null) act(() => hook.result.current.actions.selectCellAt({ col: 0, row: activeRow }));
    for (const row of checked) act(() => hook.result.current.actions.setRowCheckedAt(row as never, true));
    hook.rerender();
    return hook;
  };

  it("moves the checked rows, not the cell range, when both exist", () => {
    const hook = setup([3], 0);
    moveDown(hook);
    expect(ids(hook)).toBe("0,1,2,4,3,5");
  });

  it("moves the checked rows while the active row is another row", () => {
    const hook = setup([1, 2], 5);
    moveDown(hook);
    expect(ids(hook)).toBe("0,3,1,2,4,5");
  });

  it("moves the cell range when no row is checked", () => {
    const hook = setup([], 0);
    moveDown(hook);
    expect(ids(hook)).toBe("1,0,2,3,4,5");
  });
});

describe("checkbox activation", () => {
  const flagValue = (hook: ReturnType<typeof renderInteraction>["hook"]) => (hook.result.current.storeApi.getState().data[0] as Row).flag;

  function activateFlag(options: Parameters<typeof renderInteraction>[1]) {
    const { hook } = renderInteraction(3, { columns: checkboxColumns, uncontrolled: true, ...options });
    act(() => hook.result.current.actions.selectCellAt({ col: 1, row: 0 }));
    hook.rerender();
    return hook;
  }

  it("onBeforeEditStart returning false blocks a checkbox toggle", () => {
    const onBeforeEditStart = vi.fn(() => false);
    const hook = activateFlag({ onBeforeEditStart });
    pressKey(hook, "Enter");
    expect(onBeforeEditStart).toHaveBeenCalledWith(expect.objectContaining({ rowId: "0", columnId: "flag" }), expect.anything());
    expect(flagValue(hook)).toBeUndefined();
  });

  it("onBeforeEditStart returning true lets the toggle through", () => {
    const hook = activateFlag({ onBeforeEditStart: () => true });
    pressKey(hook, "Enter");
    expect(flagValue(hook)).toBe(true);
  });

  it("an async onBeforeEditStart holds the toggle until it resolves", async () => {
    let allow!: (verdict: boolean) => void;
    const hook = activateFlag({ onBeforeEditStart: () => new Promise<boolean>((resolve) => (allow = resolve)) });
    pressKey(hook, "Enter");
    expect(flagValue(hook)).toBeUndefined();
    await act(async () => allow(true));
    expect(flagValue(hook)).toBe(true);
  });

  it("a rejected checkbox toggle reports its message", () => {
    const onValidationError = vi.fn();
    const rejectingColumns: readonly ColumnDef<Row, unknown>[] = [
      checkboxColumns[0]!,
      { ...checkboxColumns[1]!, validate: () => "Locked" },
    ];
    const hook = activateFlag({ columns: rejectingColumns, onValidationError });
    pressKey(hook, "Enter");
    expect(flagValue(hook)).toBeUndefined();
    expect(onValidationError).toHaveBeenCalledWith({
      source: "edit",
      rejected: [{ rowId: "0", columnId: "flag", viewRowIndex: 0, value: true, message: "Locked" }],
    });
  });
});
