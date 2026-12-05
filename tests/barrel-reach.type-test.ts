/** Compile-time check: every named type a public signature reaches is importable from that signature's barrel. */
import type {
  AccessorKeyOf,
  BivariantMethod,
  ColRange,
  CompactSelectionSlice,
  DataGridFeatureProps,
  DataGridKeyProps,
  DataGridScrollProps,
  DeleteRowsOptions,
  ExtendDirection,
  GroupLabelRenderer,
  PluginCellMenuCtx,
  PluginCellMenuItems,
  PluginMenuItem,
  RejectExcessColumnKeys,
  SelectAllMatchingResult,
  SelectLineOptions,
  StandardSchemaV1FailureResult,
  StandardSchemaV1Issue,
  StandardSchemaV1PathSegment,
  StandardSchemaV1Props,
  StandardSchemaV1Result,
  StandardSchemaV1SuccessResult,
  StandardSchemaV1Types,
} from "@/registry/default/blocks/data-grid/data-grid";
import type * as Sdk from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { RejectExcessColumnKeys as SharedRejectExcessColumnKeys } from "@/registry/default/blocks/data-grid/data-grid-shared";
import type { CommentMenuSeparator } from "@/registry/default/blocks/data-grid-comments/data-grid-comments";
import type { MenuItemId } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import type { FillStoreApi, FillStoreOptions, FillStoreState, UseFillHandleOptions } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import type { ExportShapeOptions, ImportBuildResult, ResolvedImportLimits } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import type { UseDataGridPaginationServerOptions } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import type { PresenceStoreState } from "@/registry/default/blocks/data-grid-presence/data-grid-presence";
import type {
  FetchReason,
  ServerPivotOptions,
  UseDataGridServerRowsProviderProps,
  UseDataGridServerRowsRootProps,
  UseDataGridServerRowsScrollProviderProps,
} from "@/registry/default/blocks/data-grid-server/data-grid-server";
import type { GridQueryCallArgs } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import type { UrlSpecPart } from "@/registry/default/blocks/data-grid-url-state/data-grid-url-state";
import type { ViewStatePart } from "@/registry/default/blocks/data-grid-views/data-grid-views";

type Row = { id: string; name: string };

export type CoreBarrelTypes = [
  AccessorKeyOf<Row>,
  BivariantMethod<(value: string) => void>,
  ColRange,
  CompactSelectionSlice,
  DataGridFeatureProps<Row>,
  DataGridKeyProps<Row>,
  DataGridScrollProps,
  DeleteRowsOptions,
  ExtendDirection,
  GroupLabelRenderer,
  PluginCellMenuCtx,
  PluginCellMenuItems,
  PluginMenuItem,
  SelectAllMatchingResult,
  SelectLineOptions,
  StandardSchemaV1FailureResult,
  StandardSchemaV1Issue,
  StandardSchemaV1PathSegment,
  StandardSchemaV1Props,
  StandardSchemaV1Result<Row>,
  StandardSchemaV1SuccessResult<Row>,
  StandardSchemaV1Types,
];

export type AddOnBarrelTypes = [
  CommentMenuSeparator,
  MenuItemId,
  FillStoreApi,
  FillStoreOptions,
  FillStoreState,
  UseFillHandleOptions,
  ExportShapeOptions,
  ImportBuildResult<Row>,
  ResolvedImportLimits,
  UseDataGridPaginationServerOptions,
  PresenceStoreState,
  FetchReason,
  ServerPivotOptions,
  UseDataGridServerRowsProviderProps<Row>,
  UseDataGridServerRowsRootProps,
  UseDataGridServerRowsScrollProviderProps<Row>,
  GridQueryCallArgs<never>,
  UrlSpecPart,
  ViewStatePart,
];

export const accessorKey: AccessorKeyOf<Row> = "name";
// @ts-expect-error a key outside the row type
export const badAccessorKey: AccessorKeyOf<Row> = "missing";

export type ColumnKeyCheck = [RejectExcessColumnKeys<Row, never, []>, SharedRejectExcessColumnKeys<Row, never, []>];

export function pluginMenuItems(read: ReturnType<typeof Sdk.useDataGridPluginCellMenuItems>, ctx: PluginCellMenuCtx): PluginMenuItem[] {
  return read(ctx);
}
// @ts-expect-error the SDK reads plugin menu items through useDataGridPluginCellMenuItems only
export type RemovedPluginCellMenuItems = typeof Sdk.pluginCellMenuItems;
