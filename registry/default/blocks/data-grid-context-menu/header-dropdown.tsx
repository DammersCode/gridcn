"use client";

import { cloneElement, isValidElement, useContext, useRef, useState, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { useDirection } from "@base-ui/react/direction-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AnyColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { columnLabelText, GRID_ATTR, gridAttrSelector, isOwnEvent, pressedOutsideGrid, useDataGridContainer, usePressedControl } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridActions, useDataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import {
  DataGridHeaderMenuItemsContext,
  renderDropdownMenuItems,
  useDefaultHeaderMenuItems,
  type HeaderMenuItemsResolver,
} from "./menu-items";
import { useContextMenuLabels } from "./context-menu-labels";

/** Props for {@link DataGridHeaderDropdown} — matches the core's `renderHeaderMenu` render-prop ctx exactly. */
export type DataGridHeaderDropdownProps = {
  /** The header's column; the items act on it. */
  column: AnyColumnDef;
  /** The column's visible-column index. */
  index: number;
  /** The core's own ghost-chevron trigger element, styled by `header-cell.tsx`; its `aria-label` comes from the `DataGridContextMenu` labels around it. */
  trigger: ReactElement;
  /**
   * Resolves this dropdown's item set the same way `DataGridContextMenu`'s `getHeaderMenuItems`
   * does. When the dropdown renders inside a `DataGridContextMenu` wrapper, the wrapper's
   * resolver applies automatically; this prop overrides it for this dropdown only.
   */
  getHeaderMenuItems?: HeaderMenuItemsResolver | undefined;
  /** Merged into the classes of the menu content. */
  className?: string | undefined;
};

/**
 * The header items for one column, mounted only while the dropdown is open — the default set's
 * store subscriptions and the `defaults` build must not run on the column header's per-render path.
 */
function HeaderDropdownItems(props: {
  columnId: string;
  scrollRoot: HTMLElement | null;
  getHeaderMenuItems?: HeaderMenuItemsResolver | undefined;
  inheritedResolver: HeaderMenuItemsResolver | null;
}): ReactNode {
  const { columnId, scrollRoot, getHeaderMenuItems, inheritedResolver } = props;
  const actions = useDataGridActions();
  const defaultSpecs = useDefaultHeaderMenuItems({ columnId, scrollRoot });
  const resolver = getHeaderMenuItems ?? inheritedResolver;
  const specs = resolver ? resolver({ columnId, scrollRoot, actions }, defaultSpecs) : defaultSpecs;
  return renderDropdownMenuItems(specs);
}

/**
 * The primary per-column pin/sort surface: a `DropdownMenu` wrapping the core's chevron trigger,
 * whose content resolves through the same header-item spec list as the header right-click context
 * menu. Wire via `<DataGridRoot renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}>`.
 */
export function DataGridHeaderDropdown(props: DataGridHeaderDropdownProps): ReactNode {
  const { column, trigger, getHeaderMenuItems, className } = props;
  // rendered inline inside DataGridRoot's subtree (not portaled like the context menu), so the
  // container is reachable directly via the shared hook instead of a contextmenu-time ref capture.
  const scrollRoot = useDataGridContainer();
  const inheritedResolver = useContext(DataGridHeaderMenuItemsContext);
  const api = useDataGridApi();
  const labels = useContextMenuLabels();
  const keyboardOpenedRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const pressed = usePressedControl(gridAttrSelector("headerMenuPopup"), open);
  // a keyboard-opened menu ignores hover until the pointer really moves: a resting pointer under the popup took the first item's focus
  const [hoverHighlights, setHoverHighlights] = useState(true);
  const dir = useDirection();

  return (
    <DropdownMenu
      highlightItemOnHover={hoverHighlights}
      onOpenChange={(next, details) => {
        setOpen(next);
        if (!next) return;
        const target = details.event?.target;
        keyboardOpenedRef.current = target instanceof Element && target.hasAttribute(GRID_ATTR.keyboardOpen);
        setHoverHighlights(!keyboardOpenedRef.current);
        const focused = document.activeElement;
        openerRef.current = keyboardOpenedRef.current && focused instanceof HTMLElement && focused.closest("[role='columnheader']") ? focused : null;
      }}
    >
      <DropdownMenuTrigger render={isValidElement<HTMLAttributes<HTMLElement>>(trigger) ? cloneElement(trigger, { "aria-label": labels.contextMenu.columnMenuAriaLabel(columnLabelText(column)) }) : trigger} />
      {/* data-grid-header-menu-popup marks this a portal (React-tree-only bubble target) so
          header-cell.tsx's own pointerdown/click handlers can ignore events that originate here
          (its label press otherwise reassigns e.g. a "Hide column" click into a column-select). */}
      <DropdownMenuContent
        ref={popupRef}
        data-grid-header-dropdown=""
        data-grid-header-menu-popup=""
        // the popup portals to body, so it takes the grid's direction for its `rtl:` styles
        dir={dir}
        align="end"
        // size to the labels, not the chevron anchor, so no label wraps; a narrow viewport truncates them
        className={cn("w-auto max-w-(--available-width) whitespace-nowrap", className)}
        onPointerMove={(event) => {
          if (!hoverHighlights && (event.movementX !== 0 || event.movementY !== 0)) setHoverHighlights(true);
        }}
        // the trigger is a tab stop only at zero rows; openColumnMenu opens it from a focused header button or the active cell
        finalFocus={() => {
          if (!keyboardOpenedRef.current) return true;
          const active = document.activeElement;
          const ownTrigger = active?.closest(gridAttrSelector("headerMenuTrigger")) != null && isOwnEvent({ target: active }, scrollRoot.current);
          const focusIsFree = !active || active === document.body || popupRef.current?.contains(active) === true || ownTrigger;
          // Safari leaves the focus on the page after a press on a button outside the grid
          if (focusIsFree && !pressedOutsideGrid(pressed.current, scrollRoot.current)) {
            if (openerRef.current?.isConnected) openerRef.current.focus();
            else api.focus();
          }
          return false;
        }}
      >
        <HeaderDropdownItems columnId={column.id} scrollRoot={scrollRoot.current} getHeaderMenuItems={getHeaderMenuItems} inheritedResolver={inheritedResolver} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
