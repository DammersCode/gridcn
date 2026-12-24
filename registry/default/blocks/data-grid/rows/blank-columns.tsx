"use client";

import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useCellFocus } from "../cell";
import { COLUMN_BORDER } from "../columns/column-border";
import { isComposingKey } from "../interaction/is-composing-key";
import { CELL_INPUT_CLASS } from "../interaction/use-cell-editor";
import { useDataGridRootContext } from "../layout-context";
import { BLANK_COLUMN_WIDTH, blankColumnCount } from "../store/blank-columns";
import { useDataGridLabels } from "../store/hooks";
import { getInternalActions } from "../store/internal-actions";
import { useDataGridRawStore, useDataGridStore } from "../store/provider";
import type { DataGridStoreState } from "../store/types";
import type { ViewCoord } from "../types";
import { dataHeightOf, type RowGeometry } from "../virtualization/row-geometry";
import { getElementStore } from "../virtualization/use-scroll-snapshot";

/** Asks the store for more blank columns while the user scrolls to their end, and gives them back once the scroll rests with a real column in view. */
function useBlankColumnGrowth(scrollRef: RefObject<HTMLElement | null>, columnsWidth: number): void {
  const storeApi = useDataGridRawStore();
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const elementStore = getElementStore(element);
    const fit = () => {
      const { scrollLeft, clientWidth, isScrolling } = elementStore.getSnapshot();
      if (clientWidth === 0) return;
      const start = Math.abs(scrollLeft);
      const offset = Math.floor((start + clientWidth - columnsWidth) / BLANK_COLUMN_WIDTH);
      // at rest, a grid as wide as its columns would fill itself without an end
      const grow = isScrolling || clientWidth <= window.innerWidth;
      getInternalActions(storeApi)._fitBlankColumns(offset, { grow, shrink: !isScrolling && start < Math.max(1, columnsWidth) });
    };
    fit();
    return elementStore.subscribe(fit);
  }, [scrollRef, storeApi, columnsWidth]);
}

type BlankEdit = NonNullable<DataGridStoreState["blankEdit"]>;

const editorKeys: Record<string, { dx: number; dy: number }> = { Enter: { dx: 0, dy: 1 }, Tab: { dx: 1, dy: 0 } };

/** A plain text editor: the column has no type before the app adds it, so the text is parsed after that. */
function BlankColumnEditor({ edit }: { edit: BlankEdit }): ReactNode {
  const storeApi = useDataGridRawStore();
  const { _commitBlankEdit, _cancelBlankEdit } = getInternalActions(storeApi);
  const label = useDataGridLabels().headerEnd.addColumn;
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    const step = editorKeys[event.key];
    if (event.key !== "Escape" && !step) return;
    event.preventDefault();
    event.stopPropagation();
    if (step) _commitBlankEdit(event.currentTarget.value, event.shiftKey ? { dx: -step.dx, dy: -step.dy } : step);
    else _cancelBlankEdit();
  };
  return (
    <Input
      autoFocus
      data-grid-cell-editor=""
      aria-label={label}
      aria-invalid={edit.error !== null || undefined}
      title={edit.error ?? undefined}
      defaultValue={edit.initialText}
      className={CELL_INPUT_CLASS}
      onKeyDown={onKeyDown}
      onBlur={(event) => _commitBlankEdit(event.currentTarget.value)}
    />
  );
}

function ActiveBlankColumnCell({ colIndex, edit }: { colIndex: number; edit: BlankEdit | null }): ReactNode {
  const cellRef = useRef<HTMLDivElement | null>(null);
  useCellFocus(cellRef, { isActive: true, isEditing: edit !== null, errorMessage: null });
  return (
    <div
      ref={cellRef}
      role="gridcell"
      aria-colindex={colIndex + 1}
      aria-selected
      tabIndex={0}
      data-active
      data-editing={edit ? "" : undefined}
      className="relative flex size-full items-center outline-none ring-2 ring-inset ring-primary forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]"
    >
      {edit && <BlankColumnEditor key={edit.session} edit={edit} />}
    </div>
  );
}

export type DataGridBlankColumnsProps = {
  /** The data rows and blank rows in the row window, `[start, end)`. */
  start: number;
  end: number;
  geometry: RowGeometry;
  /** The top of row 0 inside the canvas. */
  top: number;
  /** `aria-rowindex` of view row `row`. */
  ariaRowIndexOf: (row: number) => number;
};

const sameCoord = (a: ViewCoord, b: ViewCoord): boolean => a.row === b.row && a.col === b.col;

/** The blank area right of the last column. Its rows and columns are lines, not cells. */
export function DataGridBlankColumns({ start, end, geometry, top, ariaRowIndexOf }: DataGridBlankColumnsProps): ReactNode {
  const { scrollRef, columns, layout, interaction } = useDataGridRootContext();
  const count = useDataGridStore(blankColumnCount);
  const active = useDataGridStore((s) => (s.activeCell !== null && s.activeCell.col >= s.visibleColumns.length ? s.activeCell : null));
  const edit = useDataGridStore((s) => s.blankEdit);
  const writes = useDataGridStore((s) => s.blankWrites);
  useBlankColumnGrowth(scrollRef, layout.totalWidth);
  const firstTop = geometry.offsetOf(start);
  const boxOf = ({ row, col }: ViewCoord): CSSProperties => ({ position: "absolute", top: geometry.offsetOf(row) - firstTop, insetInlineStart: (col - columns.length) * BLANK_COLUMN_WIDTH, width: BLANK_COLUMN_WIDTH, height: dataHeightOf(geometry, row) });
  return (
    <div
      data-grid-blank-columns=""
      className="cursor-cell"
      style={{ position: "absolute", top: top + firstTop, insetInlineStart: layout.totalWidth, width: count * BLANK_COLUMN_WIDTH, height: geometry.offsetOf(end) - firstTop }}
      onPointerDown={interaction.onBlankPointerDown}
      onMouseDown={interaction.onBlankMouseDown}
      onClick={interaction.onBlankClick}
      onDoubleClick={interaction.onBlankDoubleClick}
    >
      {Array.from({ length: Math.max(0, end - start) }, (_, i) => (
        <div key={i} aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-b border-border" style={{ top: geometry.offsetOf(start + i) - firstTop, height: dataHeightOf(geometry, start + i) }} />
      ))}
      <BlankColumnLines count={count} />
      {writes.filter(({ coord }) => coord.col >= columns.length).map((write) => (
        <div key={`${write.coord.row}-${write.coord.col}`} data-grid-blank-pending="" className="pointer-events-none flex items-center truncate px-2 text-muted-foreground" style={boxOf(write.coord)}>
          {write.text}
        </div>
      ))}
      {active !== null && (
        <div role="row" aria-rowindex={ariaRowIndexOf(active.row)} style={boxOf(active)}>
          <ActiveBlankColumnCell key={`${active.row}-${active.col}`} colIndex={active.col} edit={edit !== null && sameCoord(edit.coord, active) ? edit : null} />
        </div>
      )}
      {edit !== null && (active === null || !sameCoord(edit.coord, active)) && (
        <div role="row" aria-rowindex={ariaRowIndexOf(edit.coord.row)} style={boxOf(edit.coord)}>
          <div role="gridcell" aria-colindex={edit.coord.col + 1} data-editing="" className="relative flex size-full items-center">
            <BlankColumnEditor key={edit.session} edit={edit} />
          </div>
        </div>
      )}
    </div>
  );
}

function BlankColumnLines({ count }: { count: number }): ReactNode {
  return Array.from({ length: count }, (_, i) => (
    <div key={i} aria-hidden="true" className={cn("pointer-events-none absolute inset-y-0", COLUMN_BORDER)} style={{ insetInlineStart: i * BLANK_COLUMN_WIDTH, width: BLANK_COLUMN_WIDTH }} />
  ));
}

/** The empty header over the blank columns. */
export function DataGridBlankColumnHeader(): ReactNode {
  const { layout, headerHeight } = useDataGridRootContext();
  const count = useDataGridStore(blankColumnCount);
  if (count === 0) return null;
  return (
    <div aria-hidden="true" data-grid-blank-column-header="" className="border-b border-border bg-muted" style={{ position: "absolute", top: 0, insetInlineStart: layout.totalWidth, width: count * BLANK_COLUMN_WIDTH, height: headerHeight }}>
      <BlankColumnLines count={count} />
    </div>
  );
}
