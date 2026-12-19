"use client";

import { useCallback, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { DataGridContextMenuLabelsContext } from "./context-menu-labels";
import { useDataGridActions, type DataGridContextMenuLabels, type DeepPartialLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { GRID_ROLE_SELECTOR, dataIndexAt, gridAttrSelector, isOwnEvent, isPivotColumn, rowAtViewRow, rowIdAtViewRow, useDataGridPluginCellMenuItems, useDataGridStoreApi, viewEntryAt, type DataGridReadState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { resolveContextMenuTarget, type ContextMenuTarget } from "./resolve-context-menu-target";
import { isCellInSelection } from "./selection-queries";
import {
  DataGridHeaderMenuItemsContext,
  renderContextMenuItems,
  useDefaultCellMenuItems,
  useDefaultGroupRowMenuItems,
  useDefaultHeaderMenuItems,
  useRowOperationTargets,
  type CellMenuItemsResolver,
  type GridMenuItemSpec,
  type HeaderMenuItemsResolver,
} from "./menu-items";
import { useHasCreateRow, useHasDuplicateRow } from "./has-row-op";

type CellTarget = Extract<ContextMenuTarget, { kind: "cell" }> & { rowId: string; group?: true | undefined };
type MenuTarget = CellTarget | Extract<ContextMenuTarget, { kind: "header" }>;

const GRID_ROOT_SELECTOR = `:is(${GRID_ROLE_SELECTOR})${gridAttrSelector("instance")}`;
const TEXT_ENTRY_SELECTOR =`input, textarea, select, [contenteditable]:not([contenteditable="false"]), ${gridAttrSelector("cellEditor")}`;

function rowIdsOfViewRows(state: DataGridReadState, viewRows: readonly number[]): string[] {
  const ids: string[] = [];
  for (const viewRow of viewRows) {
    const dataIndex = dataIndexAt(state, viewRow);
    const dataRow = rowAtViewRow(state, viewRow);
    if (dataIndex !== undefined && dataRow !== undefined) ids.push(state.getRowId(dataRow, dataIndex));
  }
  return ids;
}

/** The items of a right-click on a group row: no row operation applies, so only the group items show. */
function GroupRowMenuContent({ target }: { target: CellTarget }): ReactNode {
  return renderContextMenuItems(useDefaultGroupRowMenuItems(target.row));
}

/**
 * The cell-surface items, mounted only while the menu content is open on a cell target — the
 * default set's store subscriptions (selection, clipboard, keymap, labels) and the `defaults`
 * build must not run on the wrapper's per-render path.
 */
function CellMenuContent(props: {
  target: CellTarget;
  getCellMenuItems?: CellMenuItemsResolver | undefined;
  pasteBlocked: boolean;
  onPasteBlocked: () => void;
  clipboardFailed: boolean;
  onClipboardFailed: () => void;
}): ReactNode {
  const { target, getCellMenuItems, pasteBlocked, onPasteBlocked, clipboardFailed, onClipboardFailed } = props;
  const canInsertRow = useHasCreateRow();
  const canDuplicateRow = useHasDuplicateRow();
  const actions = useDataGridActions();
  const storeApi = useDataGridStoreApi();
  const pluginCellMenuItems = useDataGridPluginCellMenuItems();
  const targets = useRowOperationTargets(target.row);
  const defaultSpecs = useDefaultCellMenuItems({
    row: target.row,
    rowId: target.rowId,
    canInsertRow,
    canDuplicateRow,
    pasteBlocked,
    onPasteBlocked,
    clipboardFailed,
    onClipboardFailed,
  });
  const targetRowIds = targets.rowIds ?? rowIdsOfViewRows(storeApi.getState(), targets.rows);
  const pluginItems = pluginCellMenuItems({ rowId: target.rowId, viewRowIndex: target.row, columnId: target.columnId, targetRowIds, actions });
  const withPlugins: GridMenuItemSpec[] = pluginItems.length > 0 ? [...defaultSpecs, { id: "sep-plugins", separator: true }, ...pluginItems] : defaultSpecs;
  const specs = getCellMenuItems
    ? getCellMenuItems({ rowId: target.rowId, viewRowIndex: target.row, columnId: target.columnId, canInsertRow, canDuplicateRow, targetRowIds, actions }, withPlugins)
    : withPlugins;
  return renderContextMenuItems(specs);
}

/** The header-surface items for a right-click header target; see {@link CellMenuContent}. */
function HeaderMenuContent(props: {
  target: Extract<ContextMenuTarget, { kind: "header" }>;
  scrollRoot: HTMLElement | null;
  getHeaderMenuItems?: HeaderMenuItemsResolver | undefined;
}): ReactNode {
  const { target, scrollRoot, getHeaderMenuItems } = props;
  const actions = useDataGridActions();
  const defaultSpecs = useDefaultHeaderMenuItems({ columnId: target.columnId, scrollRoot });
  const specs = getHeaderMenuItems ? getHeaderMenuItems({ columnId: target.columnId, scrollRoot, actions }, defaultSpecs) : defaultSpecs;
  return renderContextMenuItems(specs);
}

/** Props for {@link DataGridContextMenu}. */
export type DataGridContextMenuProps = {
  className?: string | undefined;
  children?: ReactNode | undefined;
  /**
   * Resolves the cell-surface item set (Cut/Copy/Paste, Clear contents, Fill down/right on a touch
   * selection with the fill add-on, Insert row above/below with `createRow`, Duplicate row(s) with
   * `duplicateRow`, Delete row(s)). `defaults` is the built-in set as
   * {@link GridMenuItemSpec} entries for the current state; return `defaults` unchanged, a
   * filtered/reordered/extended array, or a fully custom set. The returned array is the complete
   * item set — it owns the items, their order, and their gating. Runs during the menu content's
   * render (a plain function call, not a component), so it must not call hooks. Omit for the
   * built-in set.
   */
  getCellMenuItems?: CellMenuItemsResolver | undefined;
  /**
   * Resolves the header-surface item set (Sort asc/desc/clear, Pin to start/end/unpin, Hide column,
   * Autosize column, Autosize all columns). `defaults` is the built-in set as {@link GridMenuItemSpec} entries for the
   * current state; the return value is the complete item set. Applies to the right-click header
   * menu AND every `DataGridHeaderDropdown` rendered inside this wrapper. Runs during the menu content's render, so it must
   * not call hooks. Omit for the built-in set.
   */
  getHeaderMenuItems?: HeaderMenuItemsResolver | undefined;
  /** Overrides the strings of the cell, row, and header menus, also of each `DataGridHeaderDropdown` inside this wrapper. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridContextMenuLabels> | undefined;
};

/**
 * Wraps `children` (the grid) with the shadcn `ContextMenu`. On `contextmenu`, inspects the event
 * target to decide the surface (cell vs. header) and, for a cell outside
 * the current selection, selects that cell first (Excel behavior) before the menu opens.
 *
 * A surface that resolves to neither (row markers, empty grid space below the last row, the
 * scrollbar gutter, a hole row, ...) has no grid menu: the handler skips Base UI's default so the
 * browser menu shows there, and `onOpenChange` cancels any open that still reaches it so no empty
 * popup appears.
 */
export function DataGridContextMenu(props: DataGridContextMenuProps): ReactNode {
  const { className, children, getCellMenuItems, getHeaderMenuItems, labels } = props;
  const actions = useDataGridActions();
  const storeApi = useDataGridStoreApi();
  const [target, setTarget] = useState<MenuTarget | null>(null);
  const targetRef = useRef<MenuTarget | null>(null);
  // Lives here (not in the menu content) because the content portals and unmounts on close —
  // a permission-denied paste result must survive the close/reopen cycle to keep showing the
  // "use Ctrl+V" hint on the next open.
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const [clipboardFailed, setClipboardFailed] = useState(false);
  const [failureShown, setFailureShown] = useState(false);

  // Captured at contextmenu time: the portaled menu sits outside the root context. State, not a ref (a render-time
  // ref read bails the compiler), set with setTarget so the render that opens the menu carries it.
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);

  const onContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement> & { preventBaseUIHandler: () => void }) => {
      // Portaled popups (find panel, filter popover), nested grids, and the grid's details keep the browser menu, as does any text-entry target.
      // the first grid root in the trigger is this grid's; a nested grid's root comes after it in tree order
      const foreign = !isOwnEvent(event, event.currentTarget.querySelector(GRID_ROOT_SELECTOR));
      // Base UI's trigger also cancels the native menu in a document listener, so the event stops at the React root.
      const leaveToBrowser = () => {
        event.preventBaseUIHandler();
        event.nativeEvent.stopPropagation();
      };
      if (foreign || (event.target instanceof Element && event.target.closest(TEXT_ENTRY_SELECTOR) !== null)) {
        leaveToBrowser();
        return;
      }
      const resolved = resolveContextMenuTarget(event.target);
      // the DOM carries only view-index coords; the stable row id and the selection both come off
      // the store at event time.
      const s = storeApi.getState();
      // A generated column has no built-in header item, so it gets a menu only when the consumer resolver returns an item.
      const headerMenu =
        resolved?.kind === "header" &&
        (!isPivotColumn(s.visibleColumns[resolved.col]) ||
          (getHeaderMenuItems?.({ columnId: resolved.columnId, scrollRoot: event.target instanceof Element ? event.target.closest<HTMLElement>(GRID_ROLE_SELECTOR) : null, actions }, []).length ?? 0) > 0);
      let next: MenuTarget | null = resolved?.kind === "header" && headerMenu ? resolved : null;
      // an action column (`selectable: false`) keeps the browser's own menu, like a text field
      if (resolved?.kind === "cell" && s.visibleColumns[resolved.col]?.selectable !== false) {
        const entry = viewEntryAt(s, resolved.row);
        const row = entry.kind === "data" ? s.data[entry.dataIndex] : undefined;
        const groupRowId = entry.kind === "group" ? rowIdAtViewRow(s, resolved.row) : undefined;
        if (groupRowId !== undefined) next = { ...resolved, rowId: groupRowId, group: true };
        else if (entry.kind === "data" && row !== undefined) next = { ...resolved, rowId: s.getRowId(row, entry.dataIndex) };
      }
      targetRef.current = next;
      if (next === null) {
        leaveToBrowser();
        return;
      }
      setTarget(next);
      // explicit type parameter: consumer TypeScript doesn't infer `E = HTMLElement` from the
      // setState context type and defaults `closest` to `Element`.
      setScrollRoot(event.target instanceof Element ? event.target.closest<HTMLElement>(GRID_ROLE_SELECTOR) : null);
      if (next.kind === "cell" && !isCellInSelection(s.selection, { row: next.row, col: next.col })) {
        actions.selectCellAt({ row: next.row, col: next.col });
      }
    },
    [actions, getHeaderMenuItems, storeApi],
  );

  const onOpenChange = useCallback((open: boolean, eventDetails: ContextMenuPrimitive.Root.ChangeEventDetails) => {
    if (open && targetRef.current === null) eventDetails.cancel();
    if (!open) targetRef.current = null;
    if (open) {
      setFailureShown(clipboardFailed);
    } else if (failureShown) {
      setFailureShown(false);
      setClipboardFailed(false);
    }
  }, [clipboardFailed, failureShown]);

  return (
    <DataGridHeaderMenuItemsContext.Provider value={getHeaderMenuItems ?? null}>
      <DataGridContextMenuLabelsContext value={labels}>
        <ContextMenu onOpenChange={onOpenChange}>
          {/* The grid's own long-press dispatches contextmenu; Base UI's touch long-press would open a menu without a target. */}
          <ContextMenuTrigger className={cn("flex min-h-0 flex-1 flex-col", className)} onContextMenu={onContextMenu} onTouchStart={(event) => event.preventBaseUIHandler()}>
            {children}
          </ContextMenuTrigger>
          {/* the popup portals to body, so it takes the grid's direction for its `rtl:` styles */}
          <ContextMenuContent data-grid-context-menu="" dir={scrollRoot?.closest<HTMLElement>("[dir]")?.dir} className="max-w-(--available-width)">
            {target?.kind === "cell" && target.group && <GroupRowMenuContent target={target} />}
            {target?.kind === "cell" && !target.group && (
              <CellMenuContent
                target={target}
                getCellMenuItems={getCellMenuItems}
                pasteBlocked={pasteBlocked}
                onPasteBlocked={() => setPasteBlocked(true)}
                clipboardFailed={clipboardFailed}
                onClipboardFailed={() => setClipboardFailed(true)}
              />
            )}
            {target?.kind === "header" && (
              <HeaderMenuContent target={target} scrollRoot={scrollRoot} getHeaderMenuItems={getHeaderMenuItems} />
            )}
          </ContextMenuContent>
        </ContextMenu>
      </DataGridContextMenuLabelsContext>
    </DataGridHeaderMenuItemsContext.Provider>
  );
}
