import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import type { ReactNode } from "react";
import axe from "axe-core";
import "@/app/global.css";
import { frames } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import ActionsDemo from "./data-grid-actions-demo";
import CellErrorsDemo from "./data-grid-cell-errors-demo";
import CellTypesDemo from "./data-grid-cell-types-demo";
import ColumnDragDemo from "./data-grid-column-drag-demo";
import ColumnGroupsDemo from "./data-grid-column-groups-demo";
import ColumnLayoutDemo from "./data-grid-column-layout-demo";
import ConditionalStylingDemo from "./data-grid-conditional-styling-demo";
import ContextMenuDemo from "./data-grid-context-menu-demo";
import AsyncGatesDemo from "./data-grid-async-gates-demo";
import CrossFieldDemo from "./data-grid-cross-field-demo";
import CustomCellDemo from "./data-grid-custom-cell-demo";
import CustomHeadersDemo from "./data-grid-custom-headers-demo";
import CustomMarkersDemo from "./data-grid-custom-markers-demo";
import DataGridDemo from "./data-grid-demo";
import EventsDemo from "./data-grid-events-demo";
import FillPatternsDemo from "./data-grid-fill-patterns-demo";
import HistoryDemo from "./data-grid-history-demo";
import I18nDemo from "./data-grid-i18n-demo";
import IoDemo from "./data-grid-io-demo";
import KeybindingsDemo from "./data-grid-keybindings-demo";
import LargeDataDemo from "./data-grid-large-data-demo";
import LazyDemo from "./data-grid-lazy-demo";
import LazyReactQueryDemo from "./data-grid-lazy-react-query-demo";
import LazySwrDemo from "./data-grid-lazy-swr-demo";
import LoadingDemo from "./data-grid-loading-demo";
import MinimalDemo from "./data-grid-minimal-demo";
import PaginationDemo from "./data-grid-pagination-demo";
import PaginationReactQueryDemo from "./data-grid-pagination-react-query-demo";
import PaginationSwrDemo from "./data-grid-pagination-swr-demo";
import PerformanceDemo from "./data-grid-performance-demo";
import PinnedRowsDemo from "./data-grid-pinned-rows-demo";
import PinningDemo from "./data-grid-pinning-demo";
import PlaygroundDemo from "./data-grid-playground-demo";
import PresenceDemo from "./data-grid-presence-demo";
import CommentsDemo from "./data-grid-comments-demo";
import CommentsServerDemo from "./data-grid-comments-server-demo";
import RowMarkersDemo from "./data-grid-row-markers-demo";
import RowOpsDemo from "./data-grid-row-ops-demo";
import RowReorderDemo from "./data-grid-row-reorder-demo";
import ServerSideDemo from "./data-grid-server-side-demo";
import HeaderFilterDemo from "./data-grid-header-filter-demo";
import ServerFilterDemo from "./data-grid-server-filter-demo";
import SelectCheckboxDemo from "./data-grid-select-checkbox-demo";
import SortListDemo from "./data-grid-sort-list-demo";
import SortingFilteringDemo from "./data-grid-sorting-filtering-demo";
import StreamingDemo from "./data-grid-streaming-demo";
import StylingPatternsDemo from "./data-grid-styling-patterns-demo";
import TextUrlDemo from "./data-grid-text-url-demo";
import UrlStateDemo from "./data-grid-url-state-demo";
import ValidationDemo from "./data-grid-validation-demo";
import AnnouncementsDemo from "./data-grid-announcements-demo";
import AsyncValidationDemo from "./data-grid-async-validation-demo";
import BroadcastSelectionDemo from "./data-grid-broadcast-selection-demo";
import BulkActionsDemo from "./data-grid-bulk-actions-demo";
import CheckedRowsDemo from "./data-grid-checked-rows-demo";
import ClipboardDemo from "./data-grid-clipboard-demo";
import ClipboardProcessDemo from "./data-grid-clipboard-process-demo";
import ColorsRadiusDemo from "./data-grid-colors-radius-demo";
import ContextMenuSlotsDemo from "./data-grid-context-menu-slots-demo";
import CursorQueryDemo from "./data-grid-cursor-query-demo";
import CursorReactQueryDemo from "./data-grid-cursor-react-query-demo";
import CursorSwrDemo from "./data-grid-cursor-swr-demo";
import DatePickerDemo from "./data-grid-date-picker-demo";
import DateTimeDemo from "./data-grid-date-time-demo";
import DeleteConfirmDemo from "./data-grid-delete-confirm-demo";
import DensityDemo from "./data-grid-density-demo";
import DetailFormDemo from "./data-grid-detail-form-demo";
import DetailPanelDemo from "./data-grid-detail-panel-demo";
import EditableColumnsDemo from "./data-grid-editable-columns-demo";
import ErrorToastsDemo from "./data-grid-error-toasts-demo";
import ExportAllDemo from "./data-grid-export-all-demo";
import FilterOperatorsDemo from "./data-grid-filter-operators-demo";
import FindReplaceDemo from "./data-grid-find-replace-demo";
import GateTimeoutDemo from "./data-grid-gate-timeout-demo";
import GlobalShortcutsDemo from "./data-grid-global-shortcuts-demo";
import IdSwapDemo from "./data-grid-id-swap-demo";
import IoHooksDemo from "./data-grid-io-hooks-demo";
import ImportNewColumnsDemo from "./data-grid-import-new-columns-demo";
import KeyboardDemo from "./data-grid-keyboard-demo";
import LearnColumnsDemo from "./data-grid-learn-columns-demo";
import LearnEditDemo from "./data-grid-learn-edit-demo";
import LearnFailuresDemo from "./data-grid-learn-failures-demo";
import LearnServerRowsDemo from "./data-grid-learn-server-rows-demo";
import LearnStateDemo from "./data-grid-learn-state-demo";
import LearnStreamingDemo from "./data-grid-learn-streaming-demo";
import LearnStyleDemo from "./data-grid-learn-style-demo";
import LearnToolbarDemo from "./data-grid-learn-toolbar-demo";
import LinkedGridsDemo from "./data-grid-linked-grids-demo";
import LookupDemo from "./data-grid-lookup-demo";
import MasterDetailDemo from "./data-grid-master-detail-demo";
import MultiSelectDemo from "./data-grid-multi-select-demo";
import NumberFormatDemo from "./data-grid-number-format-demo";
import OpenEndedDemo from "./data-grid-open-ended-demo";
import PinningAllSidesDemo from "./data-grid-pinning-all-sides-demo";
import PivotDemo from "./data-grid-pivot-demo";
import PluginDemo from "./data-grid-plugin-demo";
import PointerDemo from "./data-grid-pointer-demo";
import PrintDemo from "./data-grid-print-demo";
import PushVerdictDemo from "./data-grid-push-verdict-demo";
import QuickSearchDemo from "./data-grid-quick-search-demo";
import RecordUndoDemo from "./data-grid-record-undo-demo";
import RefreshRowsDemo from "./data-grid-refresh-rows-demo";
import RememberViewDemo from "./data-grid-remember-view-demo";
import RenderCellDemo from "./data-grid-render-cell-demo";
import RoleLockDemo from "./data-grid-role-lock-demo";
import RowActionResultsDemo from "./data-grid-row-action-results-demo";
import RowFormDemo from "./data-grid-row-form-demo";
import RowGroupingDemo from "./data-grid-row-grouping-demo";
import SaveConflictDemo from "./data-grid-save-conflict-demo";
import SaveQueryDemo from "./data-grid-save-query-demo";
import SaveRevertDemo from "./data-grid-save-revert-demo";
import ScrollScalingOffDemo from "./data-grid-scroll-scaling-off-demo";
import SelectionQueryDemo from "./data-grid-selection-query-demo";
import ServerGroupingDemo from "./data-grid-server-grouping-demo";
import ServerPivotDemo from "./data-grid-server-pivot-demo";
import ServerQueryDemo from "./data-grid-server-query-demo";
import ServerSelectionDemo from "./data-grid-server-selection-demo";
import ServerTotalsDemo from "./data-grid-server-totals-demo";
import ServerTreeDemo from "./data-grid-server-tree-demo";
import StatusBarDemo from "./data-grid-status-bar-demo";
import StreamRateDemo from "./data-grid-stream-rate-demo";
import ToolbarDemo from "./data-grid-toolbar-demo";
import TouchDemo from "./data-grid-touch-demo";
import TreeChecksDemo from "./data-grid-tree-checks-demo";
import TreeDataDemo from "./data-grid-tree-data-demo";
import TreeSearchDemo from "./data-grid-tree-search-demo";
import UrlPagesDemo from "./data-grid-url-pages-demo";
import VariableHeightsDemo from "./data-grid-variable-heights-demo";
import VetoKeysDemo from "./data-grid-veto-keys-demo";
import ViewsDemo from "./data-grid-views-demo";
import WriteAckDemo from "./data-grid-write-ack-demo";

// The url-state demo ships nuqs' app-router adapter (Next.js router context, absent in this
// isolated harness). Swap it for nuqs' router-agnostic testing adapter so the same URL-state
// hooks run in-memory; the grid and its controls render exactly as in a real Next.js app.
vi.mock("nuqs/adapters/next/app", async () => {
  const { NuqsTestingAdapter } = await import("nuqs/adapters/testing");
  const { createElement } = await import("react");
  return {
    NuqsAdapter: ({ children }: { children: ReactNode }) =>
      createElement(NuqsTestingAdapter, { searchParams: "", children }),
  };
});

// Every registry:example item, by default export — the smoke proves each demo works right after
// install with zero configuration: it renders a grid, the grid carries data rows, and the demo's
// own controls above the grid (undo/redo, toolbar, mode switches, locale select, ...) are live.
// No demo-specific deep testing — that belongs in the demos' own tests.
const DEMOS: readonly [string, ReactNode][] = [
  ["actions", <ActionsDemo key="actions" />],
  ["cell-errors", <CellErrorsDemo key="cell-errors" />],
  ["cell-types", <CellTypesDemo key="cell-types" />],
  ["column-drag", <ColumnDragDemo key="column-drag" />],
  ["column-groups", <ColumnGroupsDemo key="column-groups" />],
  ["column-layout", <ColumnLayoutDemo key="column-layout" />],
  ["conditional-styling", <ConditionalStylingDemo key="conditional-styling" />],
  ["context-menu", <ContextMenuDemo key="context-menu" />],
  ["cross-field", <CrossFieldDemo key="cross-field" />],
  ["async-gates", <AsyncGatesDemo key="async-gates" />],
  ["custom-cell", <CustomCellDemo key="custom-cell" />],
  ["custom-headers", <CustomHeadersDemo key="custom-headers" />],
  ["custom-markers", <CustomMarkersDemo key="custom-markers" />],
  ["demo", <DataGridDemo key="demo" />],
  ["events", <EventsDemo key="events" />],
  ["fill-patterns", <FillPatternsDemo key="fill-patterns" />],
  ["history", <HistoryDemo key="history" />],
  ["i18n", <I18nDemo key="i18n" />],
  ["io", <IoDemo key="io" />],
  ["keybindings", <KeybindingsDemo key="keybindings" />],
  ["large-data", <LargeDataDemo key="large-data" />],
  ["lazy", <LazyDemo key="lazy" />],
  ["lazy-react-query", <LazyReactQueryDemo key="lazy-react-query" />],
  ["lazy-swr", <LazySwrDemo key="lazy-swr" />],
  ["loading", <LoadingDemo key="loading" />],
  ["minimal", <MinimalDemo key="minimal" />],
  ["pagination", <PaginationDemo key="pagination" />],
  ["pagination-react-query", <PaginationReactQueryDemo key="pagination-react-query" />],
  ["pagination-swr", <PaginationSwrDemo key="pagination-swr" />],
  ["performance", <PerformanceDemo key="performance" />],
  ["pinned-rows", <PinnedRowsDemo key="pinned-rows" />],
  ["pinning", <PinningDemo key="pinning" />],
  ["playground", <PlaygroundDemo key="playground" />],
  ["presence", <PresenceDemo key="presence" />],
  ["comments", <CommentsDemo key="comments" />],
  ["comments-server", <CommentsServerDemo key="comments-server" />],
  ["row-markers", <RowMarkersDemo key="row-markers" />],
  ["row-ops", <RowOpsDemo key="row-ops" />],
  ["row-reorder", <RowReorderDemo key="row-reorder" />],
  ["server-side", <ServerSideDemo key="server-side" />],
  ["header-filter", <HeaderFilterDemo key="header-filter" />],
  ["server-filter", <ServerFilterDemo key="server-filter" />],
  ["select-checkbox", <SelectCheckboxDemo key="select-checkbox" />],
  ["sort-list", <SortListDemo key="sort-list" />],
  ["sorting-filtering", <SortingFilteringDemo key="sorting-filtering" />],
  ["streaming", <StreamingDemo key="streaming" />],
  ["styling-patterns", <StylingPatternsDemo key="styling-patterns" />],
  ["text-url", <TextUrlDemo key="text-url" />],
  ["url-state", <UrlStateDemo key="url-state" />],
  ["validation", <ValidationDemo key="validation" />],
  ["announcements", <AnnouncementsDemo key="announcements" />],
  ["async-validation", <AsyncValidationDemo key="async-validation" />],
  ["broadcast-selection", <BroadcastSelectionDemo key="broadcast-selection" />],
  ["bulk-actions", <BulkActionsDemo key="bulk-actions" />],
  ["checked-rows", <CheckedRowsDemo key="checked-rows" />],
  ["clipboard", <ClipboardDemo key="clipboard" />],
  ["clipboard-process", <ClipboardProcessDemo key="clipboard-process" />],
  ["colors-radius", <ColorsRadiusDemo key="colors-radius" />],
  ["context-menu-slots", <ContextMenuSlotsDemo key="context-menu-slots" />],
  ["cursor-query", <CursorQueryDemo key="cursor-query" />],
  ["cursor-react-query", <CursorReactQueryDemo key="cursor-react-query" />],
  ["cursor-swr", <CursorSwrDemo key="cursor-swr" />],
  ["date-picker", <DatePickerDemo key="date-picker" />],
  ["date-time", <DateTimeDemo key="date-time" />],
  ["delete-confirm", <DeleteConfirmDemo key="delete-confirm" />],
  ["density", <DensityDemo key="density" />],
  ["detail-form", <DetailFormDemo key="detail-form" />],
  ["detail-panel", <DetailPanelDemo key="detail-panel" />],
  ["editable-columns", <EditableColumnsDemo key="editable-columns" />],
  ["error-toasts", <ErrorToastsDemo key="error-toasts" />],
  ["export-all", <ExportAllDemo key="export-all" />],
  ["filter-operators", <FilterOperatorsDemo key="filter-operators" />],
  ["find-replace", <FindReplaceDemo key="find-replace" />],
  ["gate-timeout", <GateTimeoutDemo key="gate-timeout" />],
  ["global-shortcuts", <GlobalShortcutsDemo key="global-shortcuts" />],
  ["id-swap", <IdSwapDemo key="id-swap" />],
  ["io-hooks", <IoHooksDemo key="io-hooks" />],
  ["import-new-columns", <ImportNewColumnsDemo key="import-new-columns" />],
  ["keyboard", <KeyboardDemo key="keyboard" />],
  ["learn-columns", <LearnColumnsDemo key="learn-columns" />],
  ["learn-edit", <LearnEditDemo key="learn-edit" />],
  ["learn-failures", <LearnFailuresDemo key="learn-failures" />],
  ["learn-server-rows", <LearnServerRowsDemo key="learn-server-rows" />],
  ["learn-state", <LearnStateDemo key="learn-state" />],
  ["learn-streaming", <LearnStreamingDemo key="learn-streaming" />],
  ["learn-style", <LearnStyleDemo key="learn-style" />],
  ["learn-toolbar", <LearnToolbarDemo key="learn-toolbar" />],
  ["linked-grids", <LinkedGridsDemo key="linked-grids" />],
  ["lookup", <LookupDemo key="lookup" />],
  ["master-detail", <MasterDetailDemo key="master-detail" />],
  ["multi-select", <MultiSelectDemo key="multi-select" />],
  ["number-format", <NumberFormatDemo key="number-format" />],
  ["open-ended", <OpenEndedDemo key="open-ended" />],
  ["pinning-all-sides", <PinningAllSidesDemo key="pinning-all-sides" />],
  ["pivot", <PivotDemo key="pivot" />],
  ["plugin", <PluginDemo key="plugin" />],
  ["pointer", <PointerDemo key="pointer" />],
  ["print", <PrintDemo key="print" />],
  ["push-verdict", <PushVerdictDemo key="push-verdict" />],
  ["quick-search", <QuickSearchDemo key="quick-search" />],
  ["record-undo", <RecordUndoDemo key="record-undo" />],
  ["refresh-rows", <RefreshRowsDemo key="refresh-rows" />],
  ["remember-view", <RememberViewDemo key="remember-view" />],
  ["render-cell", <RenderCellDemo key="render-cell" />],
  ["role-lock", <RoleLockDemo key="role-lock" />],
  ["row-action-results", <RowActionResultsDemo key="row-action-results" />],
  ["row-form", <RowFormDemo key="row-form" />],
  ["row-grouping", <RowGroupingDemo key="row-grouping" />],
  ["save-conflict", <SaveConflictDemo key="save-conflict" />],
  ["save-query", <SaveQueryDemo key="save-query" />],
  ["save-revert", <SaveRevertDemo key="save-revert" />],
  ["scroll-scaling-off", <ScrollScalingOffDemo key="scroll-scaling-off" />],
  ["selection-query", <SelectionQueryDemo key="selection-query" />],
  ["server-grouping", <ServerGroupingDemo key="server-grouping" />],
  ["server-pivot", <ServerPivotDemo key="server-pivot" />],
  ["server-query", <ServerQueryDemo key="server-query" />],
  ["server-selection", <ServerSelectionDemo key="server-selection" />],
  ["server-totals", <ServerTotalsDemo key="server-totals" />],
  ["server-tree", <ServerTreeDemo key="server-tree" />],
  ["status-bar", <StatusBarDemo key="status-bar" />],
  ["stream-rate", <StreamRateDemo key="stream-rate" />],
  ["toolbar", <ToolbarDemo key="toolbar" />],
  ["touch", <TouchDemo key="touch" />],
  ["tree-checks", <TreeChecksDemo key="tree-checks" />],
  ["tree-data", <TreeDataDemo key="tree-data" />],
  ["tree-search", <TreeSearchDemo key="tree-search" />],
  ["url-pages", <UrlPagesDemo key="url-pages" />],
  ["variable-heights", <VariableHeightsDemo key="variable-heights" />],
  ["veto-keys", <VetoKeysDemo key="veto-keys" />],
  ["views", <ViewsDemo key="views" />],
  ["write-ack", <WriteAckDemo key="write-ack" />],
];

// One generic commit gesture, same for every demo: activate the first real data cell, seed the
// editor with a character, commit. Best-effort (readOnly cells simply stay put) — its value is
// unlocking state-gated controls such as history's undo/redo, which start out disabled on purpose.
// Skeleton cells are excluded: loaded data replaces them, which detaches the element mid-click.
const GRID = '[role="grid"], [role="treegrid"]';
const DATA_CELL = '[role="row"][data-grid-row-index] [role="gridcell"][data-column-id]:not([data-skeleton])';

async function commitFirstCell(grid: Element): Promise<void> {
  const cell = grid.querySelector<HTMLElement>(DATA_CELL);
  if (!cell) return;
  // A test id, not the element: demo data repeats names, so the element's accessible-name locator is ambiguous.
  cell.dataset["testid"] = "smoke-first-cell";
  await userEvent.click(page.getByTestId("smoke-first-cell"));
  await userEvent.keyboard("a");
  await userEvent.keyboard("{Enter}");
  await frames(3);
}

async function axeViolations(): Promise<string[]> {
  // color-contrast needs real paint timing headless mode lacks; region: the docs page supplies the landmarks
  const rules = { "color-contrast": { enabled: false }, region: { enabled: false } };
  const { violations } = await axe.run(document.body, { rules });
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

function isLive(el: HTMLElement): boolean {
  const visible = el.offsetParent !== null || el.getClientRects().length > 0;
  if (!visible) return false;
  if (el instanceof HTMLButtonElement) return !el.disabled;
  if (el instanceof HTMLInputElement) return !el.disabled && el.type !== "hidden";
  if (el instanceof HTMLSelectElement) return !el.disabled;
  return true;
}

describe("registry demos smoke: installed demos work immediately", () => {
  for (const [name, el] of DEMOS) {
    it(`${name} renders a grid with data rows and live controls`, async () => {
      await render(el);
      // A demo that renders no grid at all is a bug, not a skip — every example ships a grid.
      await vi.waitFor(() => expect(document.querySelector(GRID)).not.toBeNull(), { timeout: 5000 });
      const grid = document.querySelector(GRID)!;
      // Async demos (lazy windows, react-query/swr pages, server-side fetch) deliver their first
      // rows after a simulated network round trip; poll until they land.
      await vi.waitFor(
        () => {
          expect(grid.querySelector(DATA_CELL)).not.toBeNull();
        },
        { timeout: 5000 },
      );
      // the browser build has no `process`, so the dev warning for an unnamed grid stays off here
      const unnamed = [...document.querySelectorAll(GRID)].filter((g) => g.getAttribute("aria-label") === "Data grid").map(() => "grid without aria-label");
      expect([...(await axeViolations()), ...unnamed], `${name}: axe violations and unnamed grids`).toEqual([]);
      await commitFirstCell(grid);
      // Controls the demo offers above the grid (before it in document order, outside the grid
      // itself): if the demo has any, at least one must be visible and enabled. Controls below the
      // grid (e.g. the cell-errors "Clear all" bar) are out of scope — some are disabled by design
      // until an error exists.
      const controls = [...document.querySelectorAll<HTMLElement>("button, input, select")].filter(
        (el) => !grid.contains(el) && (el.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      );
      if (controls.length === 0) return;
      const live = controls.filter(isLive);
      expect(
        live.length,
        `${name}: ${controls.length} control(s) above the grid, none visible and enabled: ` +
          controls.map((c) => `${c.tagName.toLowerCase()}${(c as HTMLButtonElement).disabled ? "[disabled]" : ""}`).join(", "),
      ).toBeGreaterThan(0);
    });
  }
});

describe("registry demos: color contrast of the light theme", () => {
  const tinted = DEMOS.filter(([name]) => ["styling-patterns", "conditional-styling", "render-cell"].includes(name));
  it.each(tinted)("%s passes axe color-contrast", async (_, el) => {
    await render(el);
    await vi.waitFor(() => expect(document.querySelector(DATA_CELL)).not.toBeNull(), { timeout: 5000 });
    // A cell mid fade-in fails the rule; scroll-driven animations never finish, so only time-based ones are awaited.
    await Promise.allSettled(document.getAnimations().filter((animation) => animation.timeline === document.timeline).map((animation) => animation.finished));
    const { violations } = await axe.run(document.body, { runOnly: ["color-contrast"] });
    expect(violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message ?? ""}`))).toEqual([]);
  });
});
