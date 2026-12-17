import { useEffect, useRef, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { GRID_ATTR, gridAttrSelector } from "../data-attributes";
import { fromInteractiveContent } from "../interaction/event-ownership";
import { isComposingKey } from "../interaction/is-composing-key";
import { useDataGridLabels, useDataGridRawStore, useDataGridSelector, type AnyColumnDef } from "../store";
import { columnTitleOf } from "../store/column-actions";
import { getInternalActions } from "../store/internal-actions";

// Long enough for a typical double-click, short enough that a single click still sorts at once.
const DOUBLE_CLICK_MS = 300;

const onTitle = (target: EventTarget): boolean => target instanceof Element && target.closest(gridAttrSelector("headerTitle")) !== null;
const onResizeHandle = (target: EventTarget): boolean => target instanceof Element && target.closest("[data-grid-resize-handle]") !== null;

/**
 * The inline rename of one header: whether it shows, a double-click that opens it, and a click hold
 * that keeps a title click from sorting until the double-click window passed. Without
 * `columnActions.rename` every part is inert.
 */
export function useColumnRename(column: AnyColumnDef, enabled: boolean) {
  const store = useDataGridRawStore();
  const canRename = useDataGridSelector((s) => enabled && s.columnActions?.rename !== undefined);
  const renaming = useDataGridSelector((s) => s.renamingColumnId === column.id);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearClick = () => {
    if (clickTimer.current !== null) clearTimeout(clickTimer.current);
    clickTimer.current = null;
  };
  useEffect(() => clearClick, []);
  const hasTitle = typeof column.header === "string";
  return {
    canRename,
    renaming,
    /** Runs `sort` now, or after the double-click window for a click on the title of a renamable column; `true` when it took the click. */
    holdTitleClick(event: ReactMouseEvent<HTMLElement>, sort: () => void): boolean {
      // a script or assistive technology clicks with detail 0 and never double-clicks
      if (!canRename || event.detail === 0 || !onTitle(event.target)) return false;
      clearClick();
      if (event.detail === 1) clickTimer.current = setTimeout(() => {
        clickTimer.current = null;
        sort();
      }, DOUBLE_CLICK_MS);
      return true;
    },
    onDoubleClick(event: ReactMouseEvent<HTMLElement>): void {
      event.stopPropagation();
      if (!canRename || fromInteractiveContent(event) || onResizeHandle(event.target) || (hasTitle && !onTitle(event.target))) return;
      clearClick();
      getInternalActions(store)._setRenamingColumn(column.id);
    },
  };
}

/** The input that replaces the header title during a rename: Enter or blur commits, Escape cancels. */
export function ColumnRenameInput({ column }: { column: AnyColumnDef }): ReactNode {
  const store = useDataGridRawStore();
  const labels = useDataGridLabels();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const done = useRef(false);
  const title = columnTitleOf(column);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const finish = (value: string | null, refocusGrid: boolean) => {
    if (done.current) return;
    done.current = true;
    const internal = getInternalActions(store);
    if (value === null) internal._setRenamingColumn(null);
    else internal._renameColumn(column.id, value);
    // A blur moved the focus somewhere the user chose; only a key returns it to the grid.
    if (refocusGrid) store.getState().focusImpl?.();
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    if (event.key === "Enter") finish(event.currentTarget.value, true);
    else if (event.key === "Escape") finish(null, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  return (
    <Input
      ref={inputRef}
      {...{ [GRID_ATTR.headerRenameInput]: "" }}
      defaultValue={title}
      aria-label={labels.columnActions.renameInput(title)}
      className="h-6 min-w-0 flex-1 px-1 text-sm"
      onKeyDown={onKeyDown}
      onBlur={(event: FocusEvent<HTMLInputElement>) => finish(event.currentTarget.value, false)}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
    />
  );
}
