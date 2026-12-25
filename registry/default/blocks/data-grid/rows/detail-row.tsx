"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useRef, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useDataGridActions, useDataGridInstanceId, useDataGridRow, useDataGridSelector, useDataGridRawStore } from "../store";
import { GRID_ATTR } from "../data-attributes";
import { isMacPlatform, matchKeymap } from "../keyboard";
import { closestGridRoot } from "../interaction/closest-grid-root";
import { commandCtxOf, dispatchGridAction } from "../interaction/dispatch-grid-action";
import { isFromEditorInput } from "../interaction/event-ownership";
import { isComposingKey } from "../interaction/is-composing-key";
import { isPortaledEvent, markPortaledDetailEvent } from "../interaction/portaled-events";
import { apiHandleOf } from "../store/api";
import { getInternalActions } from "../store/internal-actions";
import { reportDetailHeight, takeDetailFocusRequest } from "../store/detail-state";
import { observeSize } from "./measure-size";
import { viewRowOfDataIndex } from "../store/row-index";
import { dataIndexAt } from "../store/view-rows";
import { isExpanded } from "../store/group-state";
import { treeRowLabel } from "../store/tree-label";
import type { DataGridStoreState } from "../store/types";
import { detailCellId } from "./detail-cell-meta";
import { RenderBoundary } from "./render-boundary";
import { ReactActivity } from "./kept-details";
import { selectableColumnNear } from "../store/group-positions";

// An outline, so the ring stays put while the panel content scrolls; it also marks the focused inner scroller.
const FOCUS_RING =
  "group-focus-visible/detail:outline-2 group-focus-visible/detail:-outline-offset-2 group-focus-visible/detail:outline-primary forced-colors:group-focus-visible/detail:outline-[Highlight] has-[>:focus-visible]:outline-2 has-[>:focus-visible]:-outline-offset-2 has-[>:focus-visible]:outline-primary forced-colors:has-[>:focus-visible]:outline-[Highlight]";

const PANEL_BORDER_PX = 1;

type DetailRenderer = NonNullable<DataGridStoreState["renderDetail"]>;

/** The props of the detail row that renders below a data row. */
export type DataGridDetailRowProps = {
  viewRowIndex: number;
  rowId: string;
  /** The grid line of its data row; the detail row shares the track and sits at its end. */
  gridLine: number;
  height: number;
  /** Set for a row parked below the window on a borrowed track: the detail then starts below this data height instead of ending at the track end, so it can never cover the rendered rows above. */
  belowDataHeight?: number | undefined;
  /** The last row touches the frame of the grid or a bottom band, which draws its bottom line. */
  noBottomLine?: boolean | undefined;
  ariaRowIndex: number;
  /** `aria-level` in a view with a row hierarchy: one below its data row. */
  level?: number | undefined;
  /** The visible column count, which the one detail cell spans. */
  colSpan: number;
  renderDetail: NonNullable<DataGridStoreState["renderDetail"]>;
  /** Reports focus entering (`true`) and leaving (`false`) the detail, so the body keeps it mounted off-window meanwhile. */
  onFocusWithin?: ((rowId: string, focused: boolean) => void) | undefined;
  /** Set while `keepDetailsMounted` is on: `true` hides the row and keeps its content mounted. */
  hidden?: boolean | undefined;
};

type DetailContentProps = { renderDetail: DetailRenderer; row: unknown; rowId: string; viewRowIndex: number; dataRowIndex: number; close: () => void };

/** The consumer content; memoized so a scroll, a line change, or a selection change never calls `renderDetail` again. */
const DetailContent = memo(function DetailContent({ renderDetail, row, rowId, viewRowIndex, dataRowIndex, close }: DetailContentProps): ReactNode {
  return renderDetail({ row, rowId, viewRowIndex, dataRowIndex, close });
});

/** After a focused detail row unmounted: focus moves to the cell of its row, or to the grid root when the row left the view; never while the grid unmounts or focus went elsewhere. */
function handFocusToGrid(storeApi: ReturnType<typeof useDataGridRawStore>, actions: ReturnType<typeof useDataGridActions>, rowId: string, root: HTMLElement | null): void {
  const active = root?.ownerDocument.activeElement;
  if (!root?.isConnected || (active && active !== root.ownerDocument.body)) return;
  const s = storeApi.getState();
  const dataIndex = s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, rowId);
  const viewRow = dataIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataIndex);
  if (viewRow === -1) {
    root.focus({ preventScroll: true });
    return;
  }
  if (s.activeCell?.row !== viewRow) actions.selectCellAt({ row: viewRow, col: Math.max(0, selectableColumnNear(s.visibleColumns, s.activeCell?.col ?? 0, 0)) });
  apiHandleOf(storeApi).focus();
}

/** An open detail row: a sibling `role="row"` on the grid line of its data row, with one cell that spans every column. */
export const DataGridDetailRow = memo(function DataGridDetailRow({ viewRowIndex, rowId, gridLine, height, belowDataHeight, noBottomLine, ariaRowIndex, level, colSpan, renderDetail, onFocusWithin, hidden }: DataGridDetailRowProps): ReactNode {
  const instanceId = useDataGridInstanceId();
  const storeApi = useDataGridRawStore();
  const actions = useDataGridActions();
  const row = useDataGridRow(viewRowIndex);
  const dataRowIndex = useDataGridSelector((s) => dataIndexAt(s, viewRowIndex) ?? -1);
  const cellRef = useRef<HTMLDivElement | null>(null);
  const label = useDataGridSelector((s) => s.labels.detail.panel(treeRowLabel({ visibleColumns: s.visibleColumns, treeToggleColumn: s.detailToggleColumn, cellTypes: s.cellTypes, labels: s.labels }, row)));
  const errorLabel = useDataGridSelector((s) => s.labels.detail.error);
  const close = useCallback(() => {
    if (isExpanded(storeApi.getState().detailExpanded, rowId)) actions.toggleDetail(rowId);
  }, [storeApi, actions, rowId]);

  useLayoutEffect(() => {
    if (!takeDetailFocusRequest(storeApi, rowId)) return;
    const s = storeApi.getState();
    s.scrollToCellImpl?.({ row: viewRowIndex, col: s.activeCell?.col ?? 0 }, { withDetail: true });
    // the keyboard opened it; Firefox does not always count a focus moved after its key as a keyboard focus, and drew no ring
    // TypeScript 5 lib has no focusVisible in FocusOptions.
    const options: FocusOptions & { focusVisible?: boolean | undefined } = { preventScroll: true, focusVisible: true };
    cellRef.current?.focus(options);
  }, [storeApi, rowId, viewRowIndex]);

  // Escape and toggleDetail leave the detail for the active cell of its row; content that handled the key keeps it.
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      markPortaledDetailEvent(event);
      if (isPortaledEvent(event) || event.defaultPrevented || isComposingKey(event)) return;
      const s = storeApi.getState();
      // an open host edit owns the session: both keys stay with the content, and the edit and focus stay put
      if (s.editing) return;
      const keymapEvent = { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, altGraph: event.getModifierState("AltGraph"), code: event.code };
      const action = matchKeymap(keymapEvent, s.keymap, isMacPlatform(), (a) => (a === "toggleDetail" || a === "cancel") && s.commands?.[a]?.scope !== "editing");
      if (action === null) return;
      // a nested grid owns its Escape (it cancels its own edit or selection) and every key of its open editor
      if (closestGridRoot(event.target) !== closestGridRoot(event.currentTarget) && (action === "cancel" || isFromEditorInput(event))) return;
      // a command whose `when` declines leaves the key to the detail's own path back to the row
      if (s.commands?.[action] && s.commands[action].when?.(commandCtxOf(storeApi)) !== false) {
        dispatchGridAction({ action, actions, storeApi, scrollRef: { current: null }, scrollCellIntoView: (coord) => s.scrollToCellImpl?.(coord), preventDefault: () => event.preventDefault(), whenAsked: true });
        return;
      }
      event.preventDefault();
      if (s.activeCell?.row !== viewRowIndex) actions.selectCellAt({ row: viewRowIndex, col: Math.max(0, selectableColumnNear(s.visibleColumns, s.activeCell?.col ?? 0, 0)) });
      apiHandleOf(storeApi).focus();
      if (action === "toggleDetail") close();
    },
    [storeApi, actions, viewRowIndex, close],
  );
  const auto = row !== undefined && getInternalActions(storeApi)._detailIsAuto(row, dataRowIndex);
  const contentRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!auto || !content) return;
    const report = () => content.offsetHeight > 0 && reportDetailHeight(storeApi, rowId, content.offsetHeight + PANEL_BORDER_PX);
    report();
    return observeSize(storeApi, content, report);
  }, [auto, storeApi, rowId]);
  const focusedRef = useRef(false);
  const gridRootRef = useRef<HTMLElement | null>(null);
  const onFocus = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      focusedRef.current = true;
      const root = closestGridRoot(event.currentTarget);
      gridRootRef.current = root instanceof HTMLElement ? root : null;
      onFocusWithin?.(rowId, true);
    },
    [onFocusWithin, rowId],
  );
  const onBlur = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      // a window or tab switch blurs with no new target and keeps the element active
      if (event.relatedTarget === null && event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement)) return;
      focusedRef.current = false;
      onFocusWithin?.(rowId, false);
    },
    [onFocusWithin, rowId],
  );
  // A focused detail unmounts without a blur; only it reports, so a scroll schedules no body update.
  useEffect(
    () => () => {
      if (!focusedRef.current) return;
      onFocusWithin?.(rowId, false);
      handFocusToGrid(storeApi, actions, rowId, gridRootRef.current);
    },
    [onFocusWithin, rowId, storeApi, actions],
  );

  if (row === undefined) return null;
  const rowElement = (
    <div
      role="row"
      aria-rowindex={ariaRowIndex}
      aria-level={level}
      {...{ [GRID_ATTR.detail]: instanceId }}
      // The data row keeps the start of the shared track at its own height.
      style={{ gridColumn: "1 / -1", gridRowStart: gridLine, alignSelf: belowDataHeight === undefined ? "end" : "start", marginBlockStart: belowDataHeight, height }}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <div ref={cellRef} id={detailCellId(instanceId, rowId)} role="gridcell" aria-colindex={1} aria-colspan={colSpan} tabIndex={-1} aria-label={label} className="group/detail h-full min-w-0 outline-none">
        <div
          data-grid-detail-panel=""
          className={cn("relative h-full border-b border-border bg-background", noBottomLine && "border-b-0", FOCUS_RING)}
          // Sticky does not hold here: the canvas moves by transform, so the panel offsets by the scroll position instead.
          style={{ insetInlineStart: "var(--grid-scroll-left, 0px)", width: "var(--grid-viewport-width)" }}
        >
          {/* The fade mask sits on an inner scroller, so it never fades the panel's focus ring. A tab stop keeps text-only content scrollable from the keyboard. */}
          <div tabIndex={0} className={cn("h-full outline-none", auto ? "overflow-x-auto overflow-y-hidden supports-[animation-timeline:scroll()]:scroll-fade-x" : "overflow-auto supports-[animation-timeline:scroll()]:scroll-fade-y")}>
            <RenderBoundary scope={storeApi.getState().dataWrite} slot="renderDetail" row={row} fallback={<p className="p-4 text-sm text-muted-foreground">{errorLabel}</p>}>
              {auto ? (
                <div ref={contentRef} className="flow-root">
                  <DetailContent renderDetail={renderDetail} row={row} rowId={rowId} viewRowIndex={viewRowIndex} dataRowIndex={dataRowIndex} close={close} />
                </div>
              ) : (
                <DetailContent renderDetail={renderDetail} row={row} rowId={rowId} viewRowIndex={viewRowIndex} dataRowIndex={dataRowIndex} close={close} />
              )}
            </RenderBoundary>
          </div>
        </div>
      </div>
    </div>
  );
  return hidden === undefined || !ReactActivity ? rowElement : <ReactActivity mode={hidden ? "hidden" : "visible"}>{rowElement}</ReactActivity>;
});
