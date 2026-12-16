import type { DataGridApi, DensityMode } from "@/registry/default/blocks/data-grid/data-grid";
import { exportGrid } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import type { BenchmarkRow } from "../_lib/dataset";
import type { BenchmarkKind, Density, GridDriver, RowHeightMode } from "../_lib/driver";
import { benchmarkColumns } from "./gridcn-columns";
import { waitForScrollElement } from "./wait-for-scroll";

const DENSITY_PX: Record<DensityMode, number> = { compact: 28, default: 36, comfortable: 44 };
export const PINNED_COLUMNS = [
  ["id", "start"],
  ["name", "start"],
  ["score", "end"],
] as const;
const GRID_SELECTOR = '[role="grid"], [role="treegrid"]';

/** What the driver reaches in the stage: the grid, its rows, and the stage state the steps switch. */
export type StageHandles = {
  kind: BenchmarkKind;
  api: () => DataGridApi<BenchmarkRow> | null;
  container: () => HTMLElement | null;
  seedRows: readonly BenchmarkRow[];
  rows: () => readonly BenchmarkRow[];
  setRows(rows: readonly BenchmarkRow[]): void;
  density: () => Density;
  setDensity(density: Density): void;
  setHeights(mode: RowHeightMode): void;
  setMounted(mounted: boolean): void;
  undo(): void;
  redo(): void;
  clearHistory(): void;
};

/** Resolves as soon as the DOM under `root` makes `done` true: a mutation observer fires right after React commits. */
function untilDom(root: HTMLElement | null, done: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (!root || done()) return resolve();
    const observer = new MutationObserver(() => {
      if (!done()) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(root, { childList: true, subtree: true });
  });
}

function fire(target: EventTarget, event: Event): void {
  target.dispatchEvent(event);
}

/** The pointer and mouse events of one left click, in browser order. */
function click(cell: Element, double = false): void {
  const init = { bubbles: true, cancelable: true, composed: true, button: 0, pointerId: 1, isPrimary: true, pointerType: "mouse" };
  fire(cell, new PointerEvent("pointerdown", { ...init, buttons: 1 }));
  fire(cell, new MouseEvent("mousedown", { ...init, buttons: 1 }));
  fire(cell, new PointerEvent("pointerup", init));
  fire(cell, new MouseEvent("mouseup", init));
  fire(cell, new MouseEvent("click", init));
  // Focus is the browser's default action of a trusted mousedown, which a script event does not run.
  if (cell instanceof HTMLElement) cell.focus();
  if (double) fire(cell, new MouseEvent("dblclick", { ...init, detail: 2 }));
}

/** The gridcn driver: grid actions through the API, and user input as DOM events on the grid. */
export function createGridcnDriver(stage: StageHandles, scrollEl: HTMLElement): GridDriver {
  let scroller = scrollEl;
  let work = 0;
  let unsubscribe: (() => void) | null = null;
  let resized = false;
  const countWork = () => {
    work++;
  };
  const watchGrid = () => {
    unsubscribe?.();
    unsubscribe = stage.api()?.store.subscribe(countWork) ?? null;
    // A scroll writes no store state, but the grid renders a new range of rows for it.
    scroller.addEventListener("scroll", countWork, { passive: true });
  };
  watchGrid();

  const grid = (): DataGridApi<BenchmarkRow> => {
    const api = stage.api();
    if (!api) throw new Error("the grid is not mounted");
    return api;
  };
  const actions = () => grid().actions;
  const cellAt = (viewRowIndex: number, columnId: string) =>
    stage.container()?.querySelector(`[role="row"][aria-rowindex="${viewRowIndex + 2}"] [role="gridcell"][data-column-id="${columnId}"]`) ?? null;
  const focused = () => document.activeElement ?? document.body;

  const driver: GridDriver = {
    get scrollEl() {
      return scroller;
    },
    reset() {
      const api = stage.api();
      if (!api) {
        void driver.mount?.();
        return;
      }
      const { actions: grid } = api;
      grid.cancelEditing();
      grid.setSortState([]);
      grid.setFilterState([]);
      grid.setSearchText("");
      grid.clearSelection();
      if (stage.kind === "grouped" || stage.kind === "pivot") {
        grid.setPivot({ columnIds: [] });
        grid.setGroupBy([]);
      }
      if (stage.kind === "tree") grid.collapseAll();
      if (stage.kind === "detail") grid.setDetailExpanded({ mode: "collapsed", ids: [] });
      if (stage.kind === "pinned") for (const [id] of PINNED_COLUMNS) grid.setColumnPin(id, null);
      if (resized) for (const column of benchmarkColumns) grid.setColumnWidth(column.id, column.width);
      resized = false;
      if (stage.rows() !== stage.seedRows) stage.setRows(stage.seedRows);
      stage.clearHistory();
      stage.setDensity("default");
      stage.setHeights("fixed");
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    },
    rowAt: (index) => stage.api()?.getRowAt(index),
    rowCount: () => stage.api()?.store.getState().viewIndex.length ?? 0,
    rowHeight: () => DENSITY_PX[stage.density()],
    gridWork: () => work,
    sort: (sorts) => actions().setSortState([...sorts]),
    multiSort: (sorts) => actions().setSortState([...sorts]),
    filter: (filters) => actions().setFilterState(filters.map((filter) => ({ ...filter }))),
    search: (text) => actions().setSearchText(text),
    setDensity: stage.setDensity,
    editCells: (cells) => void actions().updateCells(cells.map((cell) => ({ ...cell })), { source: "edit" }),
    bulkEdit: (cells) => void actions().updateCells(cells.map((cell) => ({ ...cell })), { source: "edit" }),
    selectAll: () => actions().selectAll(),
    selectRange(from, to, add) {
      if (add) actions().pushRange(from);
      else actions().selectCell(from);
      actions().extendTo(to);
    },
    undo: stage.undo,
    redo: stage.redo,
    pinColumns(pinned) {
      for (const [id, side] of PINNED_COLUMNS) actions().setColumnPin(id, pinned ? side : null);
    },
    setRowHeights: stage.setHeights,
    expandAll: () => void actions().expandAll(),
    collapseAll: () => void actions().collapseAll(),
    expandToDepth: (depth) => void actions().expandToDepth(depth),
    groupBy: (columnIds) => actions().setGroupBy(columnIds),
    pivot: (columnIds) => actions().setPivot({ columnIds: columnIds ?? [] }),
    openDetails: (ids) => actions().setDetailExpanded({ mode: "collapsed", ids }),
    stream: (cells, reorder) => void actions().updateCells(cells.map((cell) => ({ ...cell })), { source: "stream", reorder }),
    clickCell(viewRowIndex, columnId, double) {
      const cell = cellAt(viewRowIndex, columnId);
      if (!cell) throw new Error(`no cell at row ${viewRowIndex}, column ${columnId}`);
      click(cell, double);
    },
    pressKey: ({ key, ctrl = false, shift = false }) => fire(focused(), new KeyboardEvent("keydown", { key, ctrlKey: ctrl, shiftKey: shift, bubbles: true, cancelable: true, composed: true })),
    typeText(text) {
      const input = focused();
      if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) throw new Error("no open cell editor");
      const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
      for (const char of text) {
        // React tracks the value through the prototype setter, so a plain assignment would not reach onChange.
        setValue?.call(input, input.value + char);
        fire(input, new InputEvent("input", { bubbles: true, data: char, inputType: "insertText" }));
      }
    },
    paste(text) {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      fire(focused(), new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    async exportCsv() {
      let bytes = 0;
      await exportGrid(grid().store.getState(), {
        format: "csv",
        output: (file) => {
          bytes = file.size;
        },
      });
      return bytes;
    },
    replaceData(seed) {
      const next = stage.rows().map((row) => ({ ...row, score: (row.score + seed * 7) % 100 }));
      return () => stage.setRows(next);
    },
    appendRows(count) {
      const rows = stage.rows();
      const added = Array.from({ length: count }, (_, i): BenchmarkRow => {
        const source = rows[i % rows.length] ?? stage.seedRows[0];
        if (!source) throw new Error("no rows to copy");
        const n = rows.length + i;
        return { ...source, id: `added-${n}`, n, email: `added${n}@example.com` };
      });
      const next = [...rows, ...added];
      return () => stage.setRows(next);
    },
    insertRows: (viewRowIndex, count) => void actions().insertRowsAt(viewRowIndex, count, "above"),
    deleteRows: (rowIds) => void actions().deleteRows(rowIds),
    duplicateRows: (rowIds) => void actions().duplicateRows(rowIds),
    checkAllRows: (checked) => actions().setAllRowsChecked(checked),
    resizeColumn(columnId, width, commit) {
      resized = true;
      if (commit) actions().setColumnWidth(columnId, width);
      else actions().previewColumnWidth(columnId, width);
    },
    autosizeColumns() {
      resized = true;
      actions().autosizeColumns();
    },
    toggleRow(viewRowIndex) {
      const id = grid().getViewRowIds()[viewRowIndex];
      if (id !== undefined) actions().toggleGroup(id);
    },
    async unmount() {
      unsubscribe?.();
      unsubscribe = null;
      stage.setMounted(false);
      await untilDom(stage.container(), () => stage.container()?.querySelector(GRID_SELECTOR) == null);
    },
    async mount() {
      stage.setMounted(true);
      await untilDom(stage.container(), () => stage.container()?.querySelector('[role="gridcell"]') != null);
      const next = await waitForScrollElement(() => stage.container()?.querySelector<HTMLElement>(GRID_SELECTOR) ?? null, new AbortController().signal);
      if (next) scroller = next;
      // A mount builds a new store, which no subscription can see.
      countWork();
      watchGrid();
    },
  };
  return driver;
}
