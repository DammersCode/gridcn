/** Compile-time check: every named type a public signature reaches is importable from that signature's barrel. */
import type {
  AccessorKeyOf,
  AggregateReducer,
  ApplyCellUpdatesOptions,
  BivariantMethod,
  ColRange,
  CompactSelectionSlice,
  DataGridFeatureProps,
  DataGridKeyProps,
  DataGridScrollProps,
  DeleteRowsOptions,
  ExpandedRuleCtx,
  ExtendDirection,
  ExternalStoreProps,
  GateAbortReason,
  GroupActionResult,
  GroupKey,
  GroupLabelCtx,
  MoveRowsTarget,
  GroupLabelRenderer,
  OwnedStoreProps,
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
import type { RecordSources } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import type { CommentMenuSeparator } from "@/registry/default/blocks/data-grid-comments/data-grid-comments";
import type { MenuItemId } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import type { FillStoreApi, FillStoreOptions, FillStoreState, UseFillHandleOptions } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import type { ExportShapeOptions, ImportBuildResult, ResolvedImportLimits } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import type {
  UseDataGridPaginationClientOptions,
  UseDataGridPaginationOptions,
  UseDataGridPaginationServerOptions,
  UseDataGridServerPagerOptions,
} from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import type { PresenceStoreState } from "@/registry/default/blocks/data-grid-presence/data-grid-presence";
import type {
  FetchReason,
  ServerPivotOptions,
  UseDataGridServerRowsProviderProps,
  UseDataGridServerRowsRootProps,
  UseDataGridServerRowsScrollProviderProps,
} from "@/registry/default/blocks/data-grid-server/data-grid-server";
import type { GridQueryCallArgs } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import type { BuiltInOperatorName, PivotKey, ResolvedQueryLimits } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query-sdk";
import type { UrlSpecPart } from "@/registry/default/blocks/data-grid-url-state/data-grid-url-state";
import type { ViewStatePart } from "@/registry/default/blocks/data-grid-views/data-grid-views";

type Row = { id: string; name: string };
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const deprecatedPaginationAliases: [
  Equal<UseDataGridPaginationClientOptions<Row>, UseDataGridPaginationOptions<Row>>,
  Equal<UseDataGridPaginationServerOptions, Omit<UseDataGridServerPagerOptions, "unit">>,
] = [true, true];

export type CoreBarrelTypes = [
  AccessorKeyOf<Row>,
  AggregateReducer<Row>,
  ExpandedRuleCtx<Row>,
  ExternalStoreProps,
  GateAbortReason,
  GroupActionResult,
  GroupKey,
  GroupLabelCtx,
  OwnedStoreProps<Row>,
  ApplyCellUpdatesOptions<Row>,
  BivariantMethod<(value: string) => void>,
  ColRange,
  CompactSelectionSlice,
  DataGridFeatureProps<Row>,
  DataGridKeyProps<Row>,
  DataGridScrollProps,
  DeleteRowsOptions,
  ExtendDirection,
  MoveRowsTarget,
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
  RecordSources<Row>,
  CommentMenuSeparator,
  MenuItemId,
  FillStoreApi,
  FillStoreOptions,
  FillStoreState,
  UseFillHandleOptions,
  ExportShapeOptions,
  ImportBuildResult<Row>,
  ResolvedImportLimits,
  UseDataGridServerPagerOptions,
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

export type StoreStateTypes = [
  Sdk.AutosizeFonts,
  Sdk.AutosizeMeasureContext,
  Sdk.DataWriteContext,
  Sdk.DetailFeature,
  Sdk.DetailRowsState,
  Sdk.EchoSequence,
  Sdk.Emit,
  Sdk.FrameTimer,
  Sdk.GroupStoreState,
  Sdk.ReadableStoreState,
  Sdk.ReadonlyStateArrays,
  Sdk.RowHeightsState,
  Sdk.InternalSyncProps,
  Sdk.Resolved<{ a?: number }>,
  Sdk.RowIndexCache,
  Sdk.RowIdOf,
  Sdk.RowRangeGesture,
  Sdk.TreeCheckState,
  Sdk.TreeFeature,
  Sdk.TreeViewFeature,
  Sdk.CheckPatch,
  Sdk.CheckRule,
  Sdk.CheckSource,
  Sdk.ChipMetrics,
  Sdk.DataGridDetailRowProps,
  Sdk.DataGridDetailShadowMaskProps,
  Sdk.DataGridDetailToggleProps,
  Sdk.DataGridTreeLeadProps,
  Sdk.DetailAt,
  Sdk.DetailFocusState,
  Sdk.DetailFocusStore,
  Sdk.DetailProps,
  Sdk.DetailRowsInputs,
  Sdk.DetailRowsWarn,
  Sdk.KeptRows,
  Sdk.OpenDetailRows,
  Sdk.ServerTreeInput,
  Sdk.TreeGroupingState,
  Sdk.TreeInput,
];

export type SdkHelperTypes = [
  BuiltInOperatorName,
  PivotKey,
  ResolvedQueryLimits,
  Sdk.CellAccessor,
  Sdk.Choice,
  Sdk.ColumnGroupNode,
  Sdk.ErrorSink,
  Sdk.GateWatch,
  Sdk.GridInteractionHandlers,
  Sdk.GroupAggregateSpec,
  Sdk.GroupBuildInput,
  Sdk.GroupPosition,
  Sdk.GroupRowMeta,
  Sdk.GroupedState,
  Sdk.GroupedView,
  Sdk.HeaderSegment,
  Sdk.Isolated<string>,
  Sdk.KeymapEvent,
  Sdk.PivotColumnDef<Row>,
  Sdk.PivotTextState,
  Sdk.RenderedRows,
  Sdk.RollbackSource<Row>,
  Sdk.RowClassNameReader,
  Sdk.RowOperationTargets,
  Sdk.SaveFn,
  Sdk.ScrollCellOptions,
  Sdk.SetFilterValuesInput,
  Sdk.TargetSource,
  Sdk.TreeLabelState,
  Sdk.ViewRowsState,
  Sdk.ViewShape,
  Sdk.ViewShapeState,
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
