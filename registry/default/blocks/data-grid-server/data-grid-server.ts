/** Public entry point — the only module consumers/docs import from. */

import type { GroupPathSegment, PivotColumnDescriptor, ServerGroupLayout, ServerGroupSlot, ServerPivotLayout, ServerTreeLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";

export {
  useDataGridServerRows,
  type UseDataGridServerRowsOptions,
  type UseDataGridServerRowsResult,
  type ServerRowsPageRequest,
  type ServerRowsRequest,
  type ServerRowsAnswer,
  type DataSourceState,
  type UseDataGridServerRowsScrollOptions,
  type UseDataGridServerRowsIdOptions,
  type UseDataGridServerRowsScrollResult,
  type UseDataGridServerRowsProviderProps,
  type UseDataGridServerRowsRootProps,
} from "./use-data-grid-server-rows";
export type { UseDataGridServerRowsScrollProviderProps } from "./scroll-types";
export type { ServerPivotOptions } from "./server-state";
export type { UseDataGridServerRowsGroupOptions } from "./use-group-blocks";
export type { UseDataGridServerRowsTreeOptions } from "./tree-lists";
export type { SaveRefreshOptions, SaveRefreshPolicy, SaveRefreshReport } from "./save-refresh";
export type { GroupPathSegment, PivotColumnDescriptor, ServerGroupLayout, ServerGroupSlot, ServerPivotLayout, ServerTreeLayout };
export { parseServerSpec, parseGroupPath, parseTreeParent, ServerSpecError, type ParseServerSpecOptions, type ServerSpecColumnRules, type ServerSpecLimits } from "./parse-server-spec";
export { parseTreeSelection, type ParsedTreeSelection } from "./parse-tree-selection";
export type { ServerChildKind, ServerGroupPath, ServerGroupRow, ServerGroupsAnswer } from "./read-groups-answer";
export type { FetchReason, ServerFetchAnswer } from "./read-answer";
