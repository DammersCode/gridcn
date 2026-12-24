import type { StoreApi } from "zustand/vanilla";
import { warnAsyncSlots } from "./async-gate";
import type { ColumnLayout, DataGridPlugin, GridCommand, SelectionState, FilterNode, Keymap } from "../types";
import { keymapContentEqual, validateKeymap, validateSharedBindings } from "../keyboard";
import { warnUnknownKeymapActions } from "../keyboard/validate-action-names";
import type { ColumnGroupModel } from "../columns/column-groups";
import type { completeColumnOrder as completeColumnOrderBase, computeColumnLayout as computeColumnLayoutBase, computeVisibleColumns as computeVisibleColumnsBase, memoizedMergeLabels, normalizeColumnLayout as normalizeColumnLayoutBase } from "./compute";
import { type ColumnLayoutParts, DEFAULT_LOCALE, holeSafeRowId } from "./compute";
import { resolveSelectionConfig } from "./selection-config";
import type { ServerPivotLayout } from "../group-types";
import type { GroupSyncMemory } from "./group-sync";
import { heldSetOf } from "./group-view";
import type { createWarnOnce } from "../is-dev";
import { warnDev } from "../is-dev";
import { NO_REMEMBERED_ROWS, hiddenCheckedRowsActive } from "./hidden-checked-rows";
import { treeChecksOf } from "./checked-rows";
import { mergePluginCommands, mergePluginKeymaps, pluginsListEqual, resolvePluginsList, warnPluginComponentRemounts } from "./plugins";
import type { ResolveWarnFlag } from "./selection-state";
import type { PivotView } from "./pivot-view";
import type { AnyColumnDef, DataGridStoreState, InternalSyncProps, ResolvedPlugins, SyncInputs } from "./types";
import type { DataWriteContext } from "./data-write-core";
import type { RowValidation } from "./row-validation";
import type { RowIndexCache } from "./row-index";
import type { RowHeights } from "./row-heights";
import { resolveMaxWriteCells } from "./write-cap";
import { at } from "../lib/typed";
import { isBuiltInAction } from "../keyboard/default-keymap";
import { recomputeSync } from "./sync-recompute";
import { getInternalActions } from "./internal-actions";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export { endAllMatching, filterSpecKey, resolveCellTypes, resolveSortLocale, sortSpecKey, withCheckboxLabels } from "./sync-helpers";
import { ADDON_COMMAND_KEYS, endAllMatching, withCheckboxLabels, type ProvidedCellTypes } from "./sync-helpers";

export type SyncMemory = {
  groupModel: ColumnGroupModel | null;
  lastPropsCellTypes: ProvidedCellTypes;
  lastSyncInputs: SyncInputs;
  lastPropsColumnGroups: InternalSyncProps["columnGroups"];
  lastPropsColumns: readonly AnyColumnDef[];
  /** With `columnActions`: ids that left `columns` and did not come back; their sorts and filters drop. */
  removedColumnIds: ReadonlySet<string>;
  lastColumnsLocale: string | undefined;
  lastKeymapProp: Keymap | undefined;
  lastCommandsProp: Record<string, GridCommand<unknown>> | null | undefined;
  lastPluginsProp: readonly DataGridPlugin[] | undefined;
  lastPropsFilterState: FilterNode[] | undefined;
  /** Whether `defaultData` seeded the store at mount; such a store never adopts a later `data` prop. */
  dataSeeded: boolean;
  warnedCommandShadow: boolean;
  warnedMovedCommands: boolean;
  claimedPlugins: readonly DataGridPlugin[] | undefined;
  releasePluginClaims: (() => void) | null;
  warnedGetRowIdSwap: boolean;
  warnedSeedChange: boolean;
  selectionControlled: boolean;
  lastKnownSelection: SelectionState;
  selectionEchoQueue: SelectionState[];
  /** The pointer press that drives the selection: `pressed` after its first change, `changed` after a later one. */
  selectionPress: { pressed: boolean; changed: boolean } | null;
  layoutEchoQueue: Partial<ColumnLayout>[];
  /** True while the `columnLayout` prop is an object; only then a fired layout is queued for its echo. */
  layoutControlled: boolean;
  group: GroupSyncMemory;
};

export type SyncPhaseDeps = {
  dataWrite: DataWriteContext;
  rowIndexCache: RowIndexCache;
  rowValidation: RowValidation;
  followView: FollowView;
  announceChecked: (s: DataGridStoreState, next: Pick<DataGridStoreState, "selection"> & Partial<Pick<DataGridStoreState, "hiddenCheckedRowIds" | "allMatching">>) => Partial<DataGridStoreState>;
  mergeLabels: ReturnType<typeof memoizedMergeLabels>;
  pluginWarnOnce: (key: string, message: string) => void;
  warnStoreOnce: ReturnType<typeof createWarnOnce>;
  warnHiddenCheckedIgnored: (reason: string) => void;
  warnedControlledSelection: ResolveWarnFlag;
  warnGroupIssues: (model: ColumnGroupModel | null) => void;
  completeColumnOrder: (columns: readonly AnyColumnDef[], order: readonly string[] | null) => ReturnType<typeof completeColumnOrderBase>;
  computeColumnLayout: (columns: readonly AnyColumnDef[], order: string[] | null, widths: Record<string, number>, hidden: readonly string[]) => ReturnType<typeof computeColumnLayoutBase>;
  computeVisibleColumns: (columns: readonly AnyColumnDef[], order: string[] | null, hidden: readonly string[], pivot: PivotView | null, groupBy: readonly string[]) => ReturnType<typeof computeVisibleColumnsBase>;
  pivotOf: (held: ServerPivotLayout | undefined, columns: readonly AnyColumnDef[], labels: DataGridStoreState["labels"]) => PivotView | null;
  normalizeColumnLayout: (columns: readonly AnyColumnDef[], parts: ColumnLayoutParts, hidden: string[]) => ReturnType<typeof normalizeColumnLayoutBase>;
  rowHeights: RowHeights;
};

export type FollowView = (
  s: DataGridStoreState,
  viewIndex: readonly number[],
  visibleColumns: readonly AnyColumnDef[],
  data?: readonly unknown[],
  getRowId?: (row: unknown, index: number) => string,
  sameRecords?: boolean,
) => Partial<DataGridStoreState>;

type ConfigEnv = {
  get: StoreApi<DataGridStoreState>["getState"];
  api: StoreApi<DataGridStoreState>;
  memory: SyncMemory;
  deps: SyncPhaseDeps;
};

type ConfigMerge = {
  nextPlugins: ResolvedPlugins | null;
  nextKeymap: Keymap | null;
  nextCommands: Record<string, GridCommand<unknown>> | null;
  commandsUpdated: boolean;
};

const CELL_MOUSE_HANDLERS = ["onCellClick", "onCellDoubleClick", "onCellContextMenu"] as const;

/** Development only: a handler written for the 2.1 `(ctx, event)` form reads `undefined` as its event. */
function warnMouseHandlerArity(props: InternalSyncProps, warnOnce: (key: string, message: string) => void): void {
  for (const name of CELL_MOUSE_HANDLERS) {
    if ((props[name]?.length ?? 0) > 1) warnOnce(`${name} arity`, `${name} declares a second parameter, but the grid passes one ctx: read the mouse event from ctx.event`);
  }
}

/** Development only: a cell type `validate` in the 2.1 `(value, row, options, labels)` form reads the ctx as its options. */
function warnCellTypeValidateArity(props: InternalSyncProps, warnOnce: (key: string, message: string) => void): void {
  for (const [key, type] of Object.entries(props.cellTypes ?? {})) {
    const validate = type?.validate;
    if (typeof validate === "function" && validate.length >= 4) warnOnce(`validate arity ${key}`, `the validate of cell type "${key}" declares a fourth parameter, but the grid passes (value, row, ctx): read ctx.options and ctx.labels`);
  }
}

function warnShadowedCommands(memory: SyncMemory, props: InternalSyncProps): void {
  if (!props.commands || memory.warnedCommandShadow || process.env.NODE_ENV === "production") return;
  const shadowed = Object.keys(props.commands).filter((name) => isBuiltInAction(name));
  if (shadowed.length === 0) return;
  memory.warnedCommandShadow = true;
  warnDev(`commands shadows built-in action(s) ${shadowed.join(", ")}; the command wins, and the built-in runs only where its when returns false`);
}

// An entry-equal `plugins` re-render (an inline array with stable members) keeps `s.plugins`, `s.commands`, and `s.keymap`'s references.
function mergeConfigSlots({ get, api, memory, deps }: ConfigEnv, props: InternalSyncProps): ConfigMerge {
  const merge: ConfigMerge = { nextPlugins: null, nextKeymap: null, nextCommands: null, commandsUpdated: false };
  const pluginsChanged = !pluginsListEqual(props.plugins, memory.lastPluginsProp);
  const keymapChanged = !keymapContentEqual(props.keymap, memory.lastKeymapProp);
  const commandsChanged = props.commands !== memory.lastCommandsProp;
  if (!pluginsChanged && !keymapChanged && !commandsChanged) return merge;
  if (pluginsChanged) {
    warnPluginComponentRemounts(get().plugins.list, props.plugins ?? [], deps.pluginWarnOnce);
    merge.nextPlugins = resolvePluginsList(props.plugins, api, deps.pluginWarnOnce);
  }
  const pluginList = (merge.nextPlugins ?? get().plugins).list;
  merge.nextKeymap = mergePluginKeymaps(pluginList, props.keymap, deps.pluginWarnOnce, props.commands);
  if (process.env.NODE_ENV !== "production") {
    validateKeymap(merge.nextKeymap);
    validateSharedBindings(merge.nextKeymap);
  }
  if (pluginsChanged || commandsChanged) {
    merge.nextCommands = mergePluginCommands(pluginList, props.commands, deps.pluginWarnOnce);
    merge.commandsUpdated = true;
  }
  memory.lastPluginsProp = props.plugins;
  memory.lastKeymapProp = props.keymap;
  memory.lastCommandsProp = props.commands;
  return merge;
}

function warnConfigKeymap({ get, memory, deps }: ConfigEnv, props: InternalSyncProps, merge: ConfigMerge): void {
  if (process.env.NODE_ENV === "production") return;
  const keymap = merge.nextKeymap ?? get().keymap;
  const commands = merge.nextCommands ?? get().commands;
  warnUnknownKeymapActions(keymap, commands, deps.pluginWarnOnce);
  if (!commands || memory.warnedMovedCommands) return;
  // Object.keys loses the key union of ADDON_COMMAND_KEYS
  const unbound = (Object.keys(ADDON_COMMAND_KEYS) as (keyof typeof ADDON_COMMAND_KEYS)[]).filter((name) => name in commands && !props.keymap?.[name as keyof Keymap] && !keymap[name as keyof Keymap]?.length);
  if (unbound.length === 0) return;
  memory.warnedMovedCommands = true;
  warnDev(`commands ${unbound.join(", ")} have no key: the add-on that binds the key is not mounted; bind the action in the keymap, for example keymap={{ ${unbound[0]}: ["${ADDON_COMMAND_KEYS[at(unbound, 0)]}"] }}`);
}

// By content, so an inline literal neither ends "all matching" nor makes a new selected-rows value on each render.
const sameRule = (a: FilterNode | undefined, b: FilterNode | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function rememberedRowsPatch(deps: SyncPhaseDeps, props: InternalSyncProps, s: DataGridStoreState, selectionConfig: ReturnType<typeof resolveSelectionConfig>): Partial<DataGridStoreState> {
  const lifetime = { ...selectionConfig, sortMode: s.sortMode, filterMode: s.filterMode };
  if (props.checkedRowsLifetime === "across-filters" && selectionConfig.totalRowCount === undefined && (s.sortMode === "server" || s.filterMode === "server")) {
    if (process.env.NODE_ENV !== "production") deps.warnHiddenCheckedIgnored("with sortMode=\"server\" or filterMode=\"server\" (the grid does not hold every row)");
  }
  const forgetsRemembered = (s.hiddenCheckedRowIds.size > 0 || s.allMatching) && !hiddenCheckedRowsActive(lifetime);
  // A changed rule would select rows the user never saw selected.
  const endsAllMatching = s.allMatching && (selectionConfig.totalRowCount === undefined || !sameRule(props.selectableFilter, s.selectableFilter));
  const rememberedPatch = endsAllMatching ? endAllMatching(s.selection) : forgetsRemembered ? NO_REMEMBERED_ROWS : null;
  // A lifetime that remembers no hidden rows drops the remembered checks of a tree check rule at once.
  const treeForget = s.treeChecks?.remembered.length && !hiddenCheckedRowsActive(lifetime) ? treeChecksOf(s)?.carry({ ...s, ...selectionConfig }, s) : undefined;
  return {
    ...rememberedPatch,
    ...(treeForget ? { treeChecks: treeForget.treeChecks, selection: treeForget.selection } : {}),
    ...(rememberedPatch ? deps.announceChecked(s, { selection: s.selection, ...rememberedPatch }) : {}),
  };
}

function configCallbacks(props: InternalSyncProps) {
  return {
    onBeforeDeleteRows: props.onBeforeDeleteRows,
    inputDebounceMs: props.inputDebounceMs,
    maxWriteCells: resolveMaxWriteCells(props.maxWriteCells),
    onPageChange: props.onPageChange,
    onPageSizeChange: props.onPageSizeChange,
    pageSizeOptions: props.pageSizeOptions,
    gateTimeoutMs: props.gateTimeoutMs,
    onRowActionSkipped: props.onRowActionSkipped,
    onGateAborted: props.onGateAborted,
    onSave: props.onSave,
    saveTimeoutMs: props.saveTimeoutMs,
    onSaveRejected: props.onSaveRejected,
    resolveSaveConflict: props.resolveSaveConflict,
    onError: props.onError,
    fetchFilterValues: props.fetchFilterValues,
    locale: props.locale ?? DEFAULT_LOCALE,
    autosizeOnMount: props.autosizeOnMount,
    onDataChange: props.onDataChange,
    validateRow: props.validateRow,
    isRowSelectable: props.isRowSelectable,
    selectableFilter: props.selectableFilter,
    processCellForClipboard: props.processCellForClipboard,
    processCellFromClipboard: props.processCellFromClipboard,
    processPaste: props.processPaste,
    sanitizeClipboardFormulas: props.sanitizeClipboardFormulas ?? true,
    copyHeaders: props.copyHeaders,
    enableMultiSort: props.enableMultiSort,
    createRow: props.createRow,
    spareRow: props.spareRow,
    spareColumn: props.spareColumn,
    enablePasteNewColumns: props.enablePasteNewColumns,
    columnActions: props.columnActions,
    onBeforeDeleteColumns: props.onBeforeDeleteColumns,
    duplicateRow: props.duplicateRow,
    onSortStateChange: props.onSortStateChange,
    onGroupByChange: props.onGroupByChange,
    onPivotChange: props.onPivotChange,
    onExpandedChange: props.onExpandedChange,
    treeToggleColumn: props.treeToggleColumn,
    onDetailExpandedChange: props.onDetailExpandedChange,
    detailToggleColumn: props.detailToggleColumn,
    keepDetailsMounted: props.keepDetailsMounted,
    renderDetail: props.renderDetail,
    onFilterStateChange: props.onFilterStateChange,
    onFilterJoinChange: props.onFilterJoinChange,
    onSearchTextChange: props.onSearchTextChange,
    onColumnLayoutChange: props.onColumnLayoutChange,
    onColumnResizing: props.onColumnResizing,
    onSelectionChange: props.onSelectionChange,
    onActiveCellChange: props.onActiveCellChange,
    onBeforeEditStart: props.onBeforeEditStart,
    onEditStart: props.onEditStart,
    onEditEnd: props.onEditEnd,
    onEditRejected: props.onEditRejected,
    onValidationError: props.onValidationError,
    onCellDoubleClick: props.onCellDoubleClick,
    onCellContextMenu: props.onCellContextMenu,
    onCellClick: props.onCellClick,
    onCellKeyDown: props.onCellKeyDown,
    onRenderedRowsChange: props.onRenderedRowsChange,
    readOnly: Boolean(props.readOnly),
    serverHeld: Boolean(props.serverHeld),
    atResultEnd: props.atResultEnd ?? true,
    serverPageSize: props.serverPageSize ?? null,
    announceResults: props.announceResults ?? false,
  };
}

function configPatch(deps: SyncPhaseDeps, props: InternalSyncProps, merge: ConfigMerge, s: DataGridStoreState): Partial<DataGridStoreState> {
  const selectionConfig = resolveSelectionConfig(props);
  const labels = deps.mergeLabels(props.labels, props.locale ?? DEFAULT_LOCALE);
  const pivot = s.pivot && labels !== s.labels ? deps.pivotOf(heldSetOf(s), s.columns, labels) : s.pivot;
  return {
    ...selectionConfig,
    ...rememberedRowsPatch(deps, props, s, selectionConfig),
    ...configCallbacks(props),
    ...(sameRule(props.selectableFilter, s.selectableFilter) ? { selectableFilter: s.selectableFilter } : null),
    labels,
    ...(labels === s.labels ? null : { cellTypes: withCheckboxLabels(s.cellTypes, labels) }),
    ...(pivot === s.pivot ? null : { pivot, visibleColumns: deps.computeVisibleColumns(s.columns, s.columnOrder, s.hiddenColumns, pivot, s.groupBy) }),
    plugins: merge.nextPlugins ?? s.plugins,
    commands: merge.commandsUpdated ? merge.nextCommands : s.commands,
    groupingEnabled: s.groupingEnabled || props.onGroupByChange !== undefined,
    keymap: merge.nextKeymap ?? s.keymap,
  };
}

export function createSyncPhase(set: StoreApi<DataGridStoreState>["setState"], get: StoreApi<DataGridStoreState>["getState"], api: StoreApi<DataGridStoreState>, memory: SyncMemory, deps: SyncPhaseDeps) {
  const env: ConfigEnv = { get, api, memory, deps };
  return {
    syncConfig(props: InternalSyncProps): void {
      memory.group.rule = props.isExpandedByDefault;
      if (process.env.NODE_ENV !== "production") {
        warnAsyncSlots(props, deps.warnStoreOnce);
        warnMouseHandlerArity(props, deps.warnStoreOnce);
        warnCellTypeValidateArity(props, deps.warnStoreOnce);
        if (props.spareColumn && !props.columnActions?.insert) deps.warnStoreOnce("spareColumn insert", "spareColumn needs columnActions.insert: pass it so a write into a blank column can add the column; no blank column renders until then");
        if (props.spareRow && !props.createRow) deps.warnStoreOnce("spareRow createRow", "spareRow needs createRow: pass createRow so the spare row can make a row; no spare row renders until then");
      }
      warnShadowedCommands(memory, props);
      const merge = mergeConfigSlots(env, props);
      warnConfigKeymap(env, props, merge);
      set((s) => configPatch(deps, props, merge, s));
      // A flip to readOnly or to a server hold cancels an open edit session (so onEditEnd fires with `cancel`): a hold
      // refuses the commit. An already-closed session has nothing to cancel.
      if ((props.readOnly || props.serverHeld) && get().editing) getInternalActions(api)._cancelEditing("readonly");
    },
    syncProps(rawProps: InternalSyncProps): void {
      const props = rawProps.getRowId ? { ...rawProps, getRowId: holeSafeRowId(rawProps.getRowId) } : rawProps;
      set((s) => recomputeSync({ memory, deps }, s, props));
    },
  };
}
