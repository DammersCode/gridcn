import { createStore, type StoreApi } from "zustand/vanilla";
import { validateKeymap, validateSharedBindings } from "../keyboard";
import { buildColumnGroupModel } from "../columns/column-groups";
import { createWarnOnce, warnDev } from "../is-dev";
import { DEFAULT_LOCALE, holeSafeRowId, memoizedMergeLabels, withGridLocale } from "./compute";
import { apiHandleOf } from "./api";
import { warnAsyncSlots } from "./async-gate";
import { createRowValidation } from "./row-validation";
import { createSyncPhase, resolveCellTypes, withCheckboxLabels, type SyncMemory } from "./sync-props";
import { createGateTracker } from "./gate-signal";
import { callIsolated } from "./write-ack";
import { createDataWriteActions, createDataWriteContext } from "./data-write";
import { registerInternalActions } from "./internal-actions";
import { createRowHeights } from "./row-heights";
import { mergePluginCommands, mergePluginKeymaps, resolvePluginsList } from "./plugins";
import { createRowIndexCache } from "./row-index";
import type { DataGridInternalActions, DataGridStoreState, InternalSyncProps } from "./types";
import { createStreamQueue } from "./stream-queue";
import { plainSeed } from "./function-seed";
import { withoutMissingFeatures } from "./feature-slots";
import { checkedChange, createCheckActions, keepTreeChecks } from "./check-actions";
import { createGroupActions } from "./group-actions";
import { createSearchActions } from "./search-actions";
import { spreadSet, withGroupLayout } from "./group-view";
import { createViewFollow } from "./view-follow";
import { buildOnce, lazyCheckActions, lazyGroupActions, lazySearchActions, lazyWriteActions } from "./lazy-actions";
import { createColumnBindings, withClientPivot } from "./column-bindings";
import { createViewRebuild } from "./view-rebuild";
import { createEditStart } from "./edit-start";
import { createEditActions, createEditInternals } from "./edit-actions";
import { createColumnActionInternals, createColumnRenameAction } from "./column-actions";
import { createCellErrorActions, createFlashCells } from "./flash-cells";
import { createSelectionEventActions } from "./selection-events";
import { createCursorActions, createSelectionActions } from "./selection-actions";
import { createColumnLayoutActions, createColumnWidthActions } from "./column-layout-actions";
import { createSpecActions } from "./spec-actions";
import { createLifecycleInternals } from "./lifecycle-internals";
import { createRegistrations } from "./registrations";
import { createBlankWrites } from "./blank-writes";
import { createSelectionInternals } from "./selection-internals";
import { resolveInitLayout, resolveInitSpec, resolveInitView, seedSyncMemory } from "./init-seed";
import { initialStoreState } from "./initial-state";
import { createUnknownColumnDrops } from "./known-columns";
import { restartRowGesture, rowGestureAt } from "./row-gestures";
import { watchStore } from "./store-watch";
import type { StoreKit, StoreScope } from "./store-kit";
import { settleBlankColumns } from "./blank-columns";
import { settleSpareRow } from "./spare-row-view";
declare const process: { env: { NODE_ENV?: string | undefined } };

type GetStore = () => StoreApi<DataGridStoreState>;
type WarnOnce = ReturnType<typeof createWarnOnce>;

/** The store-wide services: the rowId index, the async gates, the write context, and the update stream. */
function createStoreServices(getStore: GetStore, warnStoreOnce: WarnOnce, isTree: () => boolean) {
  // `rowId -> dataIndex` for updateCells: row moves invalidate it, value patches keep it warm.
  // A tree warns on its own duplicate ids; the store is not readable until createStore returns.
  const warnDuplicateRowId = (rowId: string) => isTree() || warnStoreOnce("duplicate row id", `getRowId returned the same id "${rowId}" for more than one row, so a write by that id changes only the first of those rows. Return a unique id for every row.`);
  const rowIndexCache = createRowIndexCache(process.env.NODE_ENV !== "production" ? warnDuplicateRowId : undefined);
  // The streaming bookkeeping of the write actions; _syncProps shares it by reference.
  const gates = createGateTracker({
    timeoutMs: (name) => {
      const wanted = getStore().getState().gateTimeoutMs;
      if (typeof wanted !== "object") return wanted;
      return name === "import" ? undefined : wanted[name];
    },
    aborted: (gate, reason) => {
      const onGateAborted = getStore().getState().onGateAborted;
      if (onGateAborted) callIsolated("onGateAborted threw:", () => onGateAborted({ gate, reason }));
    },
    stuck: (name) => { if (process.env.NODE_ENV !== "production") warnStoreOnce(`stuck gate ${name}`, `${name} has not settled after 30 seconds and gateTimeoutMs is not set, so the grid keeps waiting; settle the promise on every path, or set gateTimeoutMs`); },
    publish: (gatesPending) => getStore().setState({ gatesPending }),
    subscribe: (listener) => getStore().subscribe(listener),
  });
  const dataWrite = createDataWriteContext(rowIndexCache, gates);
  const streamQueue = createStreamQueue((patches, options) => void getStore().getState().actions.updateCells(patches, options));
  return { rowIndexCache, gates, dataWrite, streamQueue };
}

function createHiddenCheckedWarning(): (reason: string) => void {
  let warned = false;
  return (reason) => {
    if (warned) return;
    warned = true;
    if (process.env.NODE_ENV !== "production") warnDev(`checkedRowsLifetime="across-filters" falls back to "until-cleared" ${reason}`);
  };
}

/** Resolves everything one store needs before zustand creates it: the props, the first view, the sync memory, and the shared helpers. */
function createStoreScope(rawInit: InternalSyncProps, getStore: GetStore): StoreScope {
  const warnStoreOnce = createWarnOnce();
  if (process.env.NODE_ENV !== "production") warnAsyncSlots(rawInit, warnStoreOnce);
  const init = withoutMissingFeatures({ ...rawInit, getRowId: holeSafeRowId(rawInit.getRowId) }, rawInit, warnStoreOnce);
  const locale = init.locale ?? DEFAULT_LOCALE;
  const rowHeights = createRowHeights(init, warnStoreOnce);
  // storage widens each per-column CellType<TData, TValue, TOptions> to the untyped registry shape; narrowed back per column at lookup.
  const mergeLabels = memoizedMergeLabels();
  const labels = mergeLabels(init.labels, locale);
  const cellTypes = withCheckboxLabels(resolveCellTypes(init.cellTypes), labels);
  const initColumns = withGridLocale(init.columns, locale, cellTypes, warnStoreOnce);
  const memory = { groupModel: buildColumnGroupModel(init.columnGroups, init.columns.map((c) => c.id)) } as SyncMemory; // seedSyncMemory fills the other fields below
  const columns = createColumnBindings(memory, warnStoreOnce);
  const layout = resolveInitLayout(init, initColumns, columns);
  const drops = createUnknownColumnDrops(warnStoreOnce);
  const specSeed = { ...resolveInitSpec(init, layout, cellTypes, { memory, warnStoreOnce, drops }), layout, locale, labels, cellTypes };
  seedSyncMemory(memory, init, specSeed);
  const warnHiddenCheckedIgnored = createHiddenCheckedWarning();
  const scope = { isTree: () => init.getParentId !== undefined };
  const services = createStoreServices(getStore, warnStoreOnce, () => scope.isTree());
  const { rowIndexCache, gates, dataWrite } = services;
  const { remapEditing, carryRows, followView } = createViewFollow(rowIndexCache, warnHiddenCheckedIgnored);
  const rowValidation = createRowValidation({ getStore, rowIndexCache, gates, reportScope: createWarnOnce() });
  const warnedControlledSelection = { value: false };
  if (init.checkedRowsLifetime === "across-filters" && init.totalRowCount === undefined && (specSeed.sortMode === "server" || specSeed.filterMode === "server")) {
    if (process.env.NODE_ENV !== "production") warnHiddenCheckedIgnored("with sortMode=\"server\" or filterMode=\"server\" (the grid does not hold every row)");
  }
  const seed = { ...specSeed, ...resolveInitView(init, specSeed, { memory, dataWrite, rowIndexCache, columns, warnedControlledSelection }) };
  return Object.assign(scope, {
    ...services,
    ...columns,
    ...drops,
    ...createViewRebuild(dataWrite, followView),
    rawInit,
    init,
    seed,
    memory,
    rowHeights,
    mergeLabels,
    warnStoreOnce,
    // Plugin-conflict dev warnings, once per key per store (resolution re-runs on list changes; a static conflict must not re-warn).
    pluginWarnOnce: createWarnOnce(),
    warnHiddenCheckedIgnored,
    warnedControlledSelection,
    followView,
    remapEditing,
    carryRows,
    rowValidation,
    announceChecked: (s: DataGridStoreState, next: Parameters<typeof checkedChange>[1]) => checkedChange(s, next, () => rowIndexCache.resolve(s.data, s.getRowId)),
    edits: createEditStart({ getStore, gates, rowIndexCache, dataWrite }),
    results: { armed: false },
    pageReset: { armed: true },
  });
}

/** The plugins, keymap, and commands of the first state, resolved at creation so the server render has the band heights and `aria-rowcount`. */
function initialPlugins({ init, pluginWarnOnce }: StoreScope, api: StoreApi<DataGridStoreState>) {
  const plugins = resolvePluginsList(init.plugins, api, pluginWarnOnce);
  const keymap = mergePluginKeymaps(plugins.list, init.keymap, pluginWarnOnce, init.commands);
  const commands = mergePluginCommands(plugins.list, init.commands, pluginWarnOnce);
  if (process.env.NODE_ENV !== "production") {
    validateKeymap(keymap);
    validateSharedBindings(keymap);
  }
  return { plugins, keymap, commands };
}

/** The first state of one store with its actions, and the internal seams registered for the provider and the mounted grid. */
function initStoreState(scope: StoreScope, rawSet: StoreApi<DataGridStoreState>["setState"], get: StoreApi<DataGridStoreState>["getState"], api: StoreApi<DataGridStoreState>): DataGridStoreState {
  const { rowHeights, dataWrite } = scope;
  const set = spreadSet(rawSet, get, (s, patch) => rowHeights.derive(s, settleBlankColumns(s, settleSpareRow(s, withClientPivot(scope, s, keepTreeChecks(s, withGroupLayout(s, patch)))))));
  const kit: StoreKit = { ...scope, set, get, api };
  const firstPlugins = initialPlugins(scope, api);
  const flashes = createFlashCells(kit);
  const syncPhase = createSyncPhase(set, get, api, scope.memory, kit);
  // Built on the first call, so a grid that never writes, checks, groups or searches skips building these actions at mount.
  const writes = buildOnce(() => createDataWriteActions(set, get, {
    ctx: dataWrite,
    applyRowValidation: scope.rowValidation.apply,
    pruneRowValidationKeys: scope.rowValidation.prune,
    followView: scope.followView,
    carryRows: scope.carryRows,
    remapEditing: scope.remapEditing,
    endEditSession: scope.edits.endSession,
    renameRowKeys: (oldId, newId) => { scope.rowValidation.renameRow(oldId, newId); rowHeights.detail.rename(oldId, newId); },
    nextFlashingCells: flashes.nextFlashingCells,
  }));
  const lazyWrites = lazyWriteActions(writes, (patches, options, verdict) => scope.streamQueue.hold(patches, options, verdict), scope.warnStoreOnce);
  const checks = buildOnce(() => createCheckActions({ set, get, dataWrite, rowIndexCache: scope.rowIndexCache, warnOnce: scope.warnStoreOnce, announceChecked: scope.announceChecked, rowGestureAt, restartRowGesture: (s, target) => restartRowGesture(scope.rowIndexCache, s, target) }));
  const groups = buildOnce(() => createGroupActions({ set, get, dataWrite, followView: scope.followView, memory: scope.memory, pageReset: scope.pageReset }));
  const searches = buildOnce(() => createSearchActions({ set, get, dataWrite, memory: scope.memory, pageReset: scope.pageReset, rebuildSpecView: scope.rebuildSpecView }));
  const lazyChecks = lazyCheckActions(checks);
  const internal: DataGridInternalActions = {
    ...lazyChecks.seams,
    ...rowHeights.internalActions(set, get),
    ...lazyWrites.seams,
    ...createEditInternals(kit, writes),
    ...createColumnActionInternals(kit),
    ...createSelectionInternals(kit),
    ...createBlankWrites(kit),
    ...createLifecycleInternals(kit, syncPhase, flashes),
    ...createSelectionEventActions(kit),
    ...createRegistrations(kit),
  };
  registerInternalActions(api, internal);
  return {
    ...initialStoreState(scope),
    ...firstPlugins,
    actions: {
      ...lazyGroupActions(groups),
      ...rowHeights.actions(set, get, dataWrite),
      ...createCursorActions(kit),
      ...createSelectionActions(kit),
      ...lazyChecks.actions,
      ...createColumnWidthActions(kit),
      ...createColumnLayoutActions(kit),
      ...createColumnRenameAction(kit),
      ...createSpecActions(kit),
      ...lazySearchActions(searches, scope.warnStoreOnce),
      ...createEditActions(kit),
      // The edit commits, the bulk writers, and the row operations.
      ...lazyWrites.actions,
      ...createCellErrorActions(kit),
      flashCells: flashes.flashCells,
    },
  };
}

/** Creates one grid's vanilla store instance. */
export function createDataGridStore(rawInit: InternalSyncProps): StoreApi<DataGridStoreState> {
  const scope = createStoreScope(rawInit, () => store);
  const store = createStore<DataGridStoreState>((rawSet, get, api) => initStoreState(scope, rawSet, get, api));
  // Set after creation, so the plugin handle's eager state read resolves.
  scope.dataWrite.pluginApi = apiHandleOf(store);
  // Filter and sort settle the view in the same write as the spec change. Speak only when the rows or the sort order changed.
  watchStore(store, scope);
  scope.isTree = () => store.getState().getParentId !== undefined;
  const initCheckedIds = scope.init.checkedRowIds ?? plainSeed(scope.init.defaultCheckedRowIds);
  if (initCheckedIds) store.getState().actions.setCheckedRowIds(initCheckedIds);
  return Object.assign(store, { setState: spreadSet(store.setState, store.getState) });
}
