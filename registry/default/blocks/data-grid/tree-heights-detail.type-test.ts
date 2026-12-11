import type { ReactNode } from "react";
import type { StoreApi } from "zustand/vanilla";
import { DataGrid, useDataGridStoreProps, type ColumnDef, type DataGridApi, type DataGridProps, type DataGridSyncProps, type DataGridDetailFeature, type DataGridTreeFeature, type DetailRenderCtx, type OverlayPluginCtx, type RowTrack } from "./data-grid";
import { emitGridError, type ExpandedState, type LiveAnnouncementKind, type useDataGridAnnounce } from "./data-grid-sdk";
import type { DataGridStoreState } from "./store";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; name: string; parent: string | null; lines: number };
declare const rows: Row[];
declare const columns: ColumnDef<Row>[];
declare const store: StoreApi<DataGridStoreState>;
const open: ExpandedState = { mode: "collapsed", ids: ["a"] };

export function detailRowsInferTheRow() {
  DataGrid({
    data: rows,
    columns,
    detailExpanded: open,
    onDetailExpandedChange: (next) => void next.ids,
    hasDetail: (row) => row.lines > 0,
    detailHeight: (row, dataRowIndex) => row.lines * 36 + dataRowIndex,
    detail: detailRows, renderDetail: (ctx): ReactNode => {
      ctx.row.name satisfies string;
      ctx.rowId satisfies string;
      ctx.viewRowIndex satisfies number;
      ctx.close();
      return null;
    },
  });
  useDataGridStoreProps({ data: rows, columns, defaultDetailExpanded: open, detail: detailRows, renderDetail: ({ row }) => row.name });
  DataGrid({ store });
}

export function detailRowsRejectMisuse() {
  // @ts-expect-error ctx.row is a Row
  DataGrid({ data: rows, columns, detail: detailRows, renderDetail: (ctx: { row: { other: number } }) => ctx.row.other });
  // @ts-expect-error hasDetail reads a Row
  DataGrid({ data: rows, columns, hasDetail: (row: { other: number }) => row.other > 0, detail: detailRows, renderDetail: () => null });
  DataGrid({ data: rows, columns, hasDetail: (row, dataRowIndex) => row.lines > dataRowIndex, defaultDetailExpanded: () => ({ mode: "collapsed", ids: [] }), defaultExpanded: () => null, detail: detailRows, renderDetail: () => null });
  // @ts-expect-error detailHeight returns a number
  DataGrid({ data: rows, columns, detailHeight: (row) => row.name, detail: detailRows, renderDetail: () => null });
}

export function treeAndHeightsInferTheRow() {
  DataGrid({
    data: rows,
    columns,
    tree: treeData, getParentId: (row, dataRowIndex) => (dataRowIndex > 0 ? row.parent : null),
    treeToggleColumn: "name",
    defaultExpanded: open,
    getRowHeight: (row, dataRowIndex) => row.lines * 20 + dataRowIndex,
  });
  DataGrid({ data: rows, columns, getRowHeight: (row) => (row.lines > 1 ? "auto" : 36) });
  const untyped: Pick<DataGridSyncProps, "getRowHeight"> = { getRowHeight: (row) => (row === null ? 1 : 2) };
  void untyped;
}

export function treeAndHeightsRejectMisuse() {
  // @ts-expect-error getParentId returns a row id
  DataGrid({ data: rows, columns, tree: treeData, getParentId: (row: Row) => row.lines });
  // @ts-expect-error getParentId reads a Row
  DataGrid({ data: rows, columns, tree: treeData, getParentId: (row: { other: string }) => row.other });
  // @ts-expect-error getRowHeight returns a number or "auto"
  DataGrid({ data: rows, columns, getRowHeight: (row: Row) => row.name });
  // @ts-expect-error getRowHeight rejects a string other than "auto"
  DataGrid({ data: rows, columns, getRowHeight: () => "fit" as const });
  // @ts-expect-error treeToggleColumn is one column id
  DataGrid({ data: rows, columns, tree: treeData, getParentId: (row: Row) => row.parent, treeToggleColumn: ["name"] });
}

export const renderOrderDetail =(ctx: DetailRenderCtx<Row>): ReactNode => ctx.row.name;
DataGrid({ data: rows, columns, detail: detailRows, renderDetail: renderOrderDetail });
// @ts-expect-error DetailRenderCtx carries the row type
export const wrongDetail: DataGridProps<Row>["renderDetail"] = (ctx: DetailRenderCtx<{ other: number }>) => ctx.row.other;

export function overlayTracks(ctx: OverlayPluginCtx, rect: Parameters<OverlayPluginCtx["rowTracks"]>[0]) {
  const tracks: RowTrack[] = ctx.rowTracks(rect);
  tracks[0]?.gridRowStart satisfies number | undefined;
  tracks[0]?.marginBlockEnd satisfies number | undefined;
}

export function refreshFromTheHandle(api: DataGridApi<Row>) {
  api.actions.refreshRowHeights();
  api.actions.toggleDetail("a");
}

export function expandToDepthReportsItsResult(api: DataGridApi<Row>) {
  const result = api.actions.expandToDepth(Infinity);
  if (!result.ok) result.reason satisfies "server-groups" | "invalid" | "limit";
  // @ts-expect-error depth is a number
  api.actions.expandToDepth("1");
  // @ts-expect-error depth is required
  api.actions.expandToDepth();
}

export function announceFromAPlugin(announce: ReturnType<typeof useDataGridAnnounce>) {
  announce("groupExpanded", 4);
  "detailOpened" satisfies LiveAnnouncementKind;
  // @ts-expect-error a detail announcement needs the row label, which announce cannot pass
  announce("detailOpened", 0);
  // @ts-expect-error a detail announcement needs the row label, which announce cannot pass
  announce("detailClosed", 0);
}

export function featureTypesHaveNames(api: DataGridApi<Row>) {
  const tree: DataGridTreeFeature = treeData;
  const detail: DataGridDetailFeature = detailRows;
  DataGrid({ data: rows, columns, tree, detail });
  // @ts-expect-error the feature types are opaque, so no engine member is public
  void treeData.computeTreeView;
  // @ts-expect-error the feature types are opaque, so no engine member is public
  void detailRows.Row;
  // @ts-expect-error a detail feature is no tree feature
  DataGrid({ data: rows, columns, tree: detailRows });
  // @ts-expect-error an object literal is no tree feature
  DataGrid({ data: rows, columns, tree: {} });
  // @ts-expect-error the plugin read state hides the tree engine
  void api.store.getState().tree;
  // @ts-expect-error the plugin read state hides the detail engine
  void api.store.getState().detail;
  // @ts-expect-error the plugin read state hides the gesture slots
  void api.store.getState().rowRangeGesture;
  // @ts-expect-error the plugin read state hides the controlled flags
  void api.store.getState().sortControlled;
  // @ts-expect-error the plugin read state hides the resolved plugin list
  void api.store.getState().plugins;
  // @ts-expect-error the plugin read state hides the consumer callbacks
  void api.store.getState().onExpandedChange;
}

export function errorChannelTypes(api: DataGridApi<Row>) {
  DataGrid({
    data: rows,
    columns,
    onError: (event) => {
      event.code satisfies string;
      event.message satisfies string;
      event.retry?.();
    },
    resolveSaveConflict: (ctx) => {
      ctx.attempt satisfies number;
      return "theirs";
    },
  });
  emitGridError(api.store, { code: "my-plugin-load-failed", message: "Could not sync.", error: null });
  // @ts-expect-error a plugin passes its own display text
  emitGridError(api.store, { code: "my-plugin-load-failed", error: null });
  // @ts-expect-error every event has a code
  emitGridError(api.store, { message: "Could not sync.", error: null });
}
