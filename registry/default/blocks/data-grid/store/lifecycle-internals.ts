import { stopRenameWait } from "./column-actions";
import { claimPluginAttachments, mergePluginCommands, mergePluginKeymaps, pluginsListEqual, resolvePluginsList } from "./plugins";
import { cancelSearchScan } from "./search-after-write";
import { releaseDictionaries } from "./search-columns";
import { releaseSortKeys } from "./sort-key-cache";
import { releaseSearchViews } from "./search-view-cache";
import { withoutMissingFeatures } from "./feature-slots";
import { getInternalActions } from "./internal-actions";
import { pruneFlashingCells, type createFlashCells } from "./flash-cells";
import type { StoreKit } from "./store-kit";
import type { createSyncPhase } from "./sync-props";
import type { DataGridInternalActions } from "./types";

function syncPluginClaims({ set, get, api, memory, pluginWarnOnce }: StoreKit): void {
  const list = memory.lastPluginsProp;
  if (memory.releasePluginClaims && pluginsListEqual(list, memory.claimedPlugins)) return;
  memory.releasePluginClaims?.();
  const claim = claimPluginAttachments(list ?? [], api, pluginWarnOnce);
  memory.releasePluginClaims = claim.release;
  memory.claimedPlugins = list;
  const resolved = resolvePluginsList(claim.kept, api, pluginWarnOnce);
  if (pluginsListEqual(resolved.list, get().plugins.list)) return;
  set({
    plugins: resolved,
    keymap: mergePluginKeymaps(resolved.list, memory.lastKeymapProp, pluginWarnOnce, memory.lastCommandsProp),
    commands: mergePluginCommands(resolved.list, memory.lastCommandsProp ?? undefined, pluginWarnOnce),
  });
}

type LifecycleInternals = Pick<
  DataGridInternalActions,
  "_syncConfig" | "_syncProps" | "_syncPluginClaims" | "_releasePluginClaims" | "_armWrites" | "_disposeWrites" | "_gates" | "_armResultsAnnouncement" | "_armPageReset" | "_pruneFlashingCells"
>;

/** The provider seams: the prop syncs, the plugin claims, and the arm and dispose of the writes. */
export function createLifecycleInternals(kit: StoreKit, syncPhase: ReturnType<typeof createSyncPhase>, flashes: ReturnType<typeof createFlashCells>): LifecycleInternals {
  const { rawInit, warnStoreOnce, memory, dataWrite, gates } = kit;
  return {
    _syncConfig: (props) => syncPhase.syncConfig(withoutMissingFeatures(props, rawInit, warnStoreOnce)),
    _syncProps: (props) => syncPhase.syncProps(withoutMissingFeatures(props, rawInit, warnStoreOnce)),
    _syncPluginClaims: () => syncPluginClaims(kit),
    _releasePluginClaims() {
      memory.releasePluginClaims?.();
      memory.releasePluginClaims = null;
    },
    _armWrites() {
      dataWrite.disposed = false;
      // the texts that a hidden grid kept
      if (kit.get().blankWrites.length > 0) getInternalActions(kit.api)._landBlankWrites();
    },
    _disposeWrites() {
      dataWrite.disposed = true;
      dataWrite.frame.cancel();
      cancelSearchScan(dataWrite);
      releaseDictionaries(dataWrite);
      releaseSortKeys(dataWrite);
      releaseSearchViews(dataWrite);
      dataWrite.abortConflicts?.();
      stopRenameWait(kit);
      gates.abort();
      flashes.dispose();
    },
    _gates: () => gates,
    _armResultsAnnouncement() {
      kit.results.armed = true;
    },
    _armPageReset(armed) {
      kit.pageReset.armed = armed;
    },
    _pruneFlashingCells: (keptViewRows) => pruneFlashingCells(kit, keptViewRows),
  };
}
