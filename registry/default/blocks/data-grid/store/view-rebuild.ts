import { computeSearchMatches, fullViewOf, viewWindowOf, windowView } from "./compute";
import { resetDeferredRows, viewIndexOf } from "./data-write";
import type { DataWriteContext } from "./data-write-core";
import { clearStaleRows } from "./server-stale";
import type { FollowView } from "./sync-props";
import type { DataGridStoreState } from "./types";

type SpecChange = Partial<Pick<DataGridStoreState, "sortState" | "filterState" | "filterJoin" | "page" | "pageSize">>;

/** The view rebuilds of one store after a sort, filter, join, page, or column change. */
export function createViewRebuild(dataWrite: DataWriteContext, followView: FollowView) {
  /** The fields that follow a new `viewIndex`: the stale rows it clears, the selection that follows it from `followFrom`, and the search matches. */
  const viewWith = (s2: DataGridStoreState, viewIndex: number[], followFrom = s2): Partial<DataGridStoreState> => ({
    viewIndex,
    ...clearStaleRows(dataWrite),
    ...followView(followFrom, viewIndex, s2.visibleColumns),
    ...computeSearchMatches(s2, { viewIndex }),
  });
  /** The full view rebuild for a new sort, filter, join, or page in `next`; `viewIndex` passes a view the caller already derived. */
  const rebuildSpecView = (s2: DataGridStoreState, next: SpecChange, followFrom = s2, viewIndex = viewIndexOf({ ...s2, ...next })): Partial<DataGridStoreState> => {
    resetDeferredRows(dataWrite);
    return viewWith(s2, viewIndex, followFrom);
  };
  const rebuildPageView = (s2: DataGridStoreState, page: number, pageSize: number | null): Partial<DataGridStoreState> => ({
    page,
    pageSize,
    // Only a full rebuild re-places the deferred rows; a re-window leaves them to the pending frame or reconcileView.
    ...(s2.viewStale ? rebuildSpecView(s2, { page, pageSize }) : viewWith(s2, windowView(fullViewOf(s2.viewIndex), viewWindowOf({ page, pageSize }), s2.viewIndex))),
    ...(page !== s2.page || pageSize !== s2.pageSize ? { activeCell: null } : {}),
  });
  return { viewWith, rebuildSpecView, rebuildPageView };
}

export type ViewRebuild = ReturnType<typeof createViewRebuild>;
