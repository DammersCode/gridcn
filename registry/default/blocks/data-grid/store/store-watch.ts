import type { StoreApi } from "zustand/vanilla";
import { loadedRowCount, newlyFailedGroupLabel, nextAnnouncement } from "./announcements";
import { fullViewOf } from "./compute";
import { treeFeatureOf } from "./feature-slots";
import { leafViewOf } from "./group-readers";
import { warnUnhandledServerSpec } from "./server-spec-warning";
import type { StoreScope } from "./store-kit";
import type { DataGridStoreState, LiveAnnouncement } from "./types";

/** Longest wait between two "view stale" announcements of one grid. */
const VIEW_STALE_ANNOUNCEMENT_INTERVAL_MS = 30_000;

const sortKey = (s: DataGridStoreState) => JSON.stringify(s.sortState);
const sameRows = (a: readonly number[], b: readonly number[]) => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

/** The results count after a client filter or sort that changed the rows or their order; a paged grid counts every page, like the footer. */
function resultsAnnouncement(state: DataGridStoreState, prev: DataGridStoreState): LiveAnnouncement | null {
  const filterMoved = state.filterMode === "client" && (state.filterState !== prev.filterState || state.filterJoin !== prev.filterJoin);
  const sortMoved = state.sortMode === "client" && state.sortState !== prev.sortState;
  if (!filterMoved && !sortMoved) return null;
  const view = leafViewOf(state);
  if (sameRows(view, leafViewOf(prev)) && sortKey(state) === sortKey(prev)) return null;
  const loaded = loadedRowCount(view, state.data);
  return nextAnnouncement(state.liveAnnouncement, "results", loaded, loaded < view.length);
}

/** Wires the store-wide subscription: the stream queue release, the server spec warning, and the live announcements. */
export function watchStore(store: StoreApi<DataGridStoreState>, { streamQueue, seed, warnStoreOnce, results }: StoreScope): void {
  let staleAnnouncedAt = -Infinity;
  const announcementOf = (state: DataGridStoreState, prev: DataGridStoreState): LiveAnnouncement | null => {
    const failedLabel = newlyFailedGroupLabel(state, prev) ?? treeFeatureOf(fullViewOf(state.viewIndex))?.newlyFailedTreeLabel(state, prev);
    if (failedLabel !== undefined) return nextAnnouncement(state.liveAnnouncement, "groupFailed", 0, false, failedLabel);
    if (state.viewStale && !prev.viewStale && Date.now() - staleAnnouncedAt >= VIEW_STALE_ANNOUNCEMENT_INTERVAL_MS) {
      staleAnnouncedAt = Date.now();
      return nextAnnouncement(state.liveAnnouncement, "viewStale", 0);
    }
    if (!results.armed || !state.announceResults) return null;
    if (typeof state.totalRowCount === "number" && state.totalRowCount !== prev.totalRowCount) return nextAnnouncement(state.liveAnnouncement, "results", state.totalRowCount);
    return resultsAnnouncement(state, prev);
  };
  store.subscribe((state, prev) => {
    if (state.saveStatus !== prev.saveStatus) streamQueue.release(state.saveStatus);
    if (state.totalRowCount !== undefined && !seed.warnsUnhandledSpecAtMount) warnUnhandledServerSpec(state, prev, warnStoreOnce);
    const liveAnnouncement = announcementOf(state, prev);
    if (liveAnnouncement) store.setState({ liveAnnouncement });
  });
}
