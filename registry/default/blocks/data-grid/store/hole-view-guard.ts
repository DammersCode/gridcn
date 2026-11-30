import type { StoreApi } from "zustand/vanilla";
import { warnDev } from "../is-dev";
import type { DataGridStoreState } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

function hasHole(data: readonly unknown[]): boolean {
  // drops the loop from a production build, where no call remains but the function stays
  if (process.env.NODE_ENV === "production") return false;
  for (let i = 0; i < data.length; i++) if (data[i] === undefined) return true;
  return false;
}

/** Warns once per store when a client sort or filter changes while `data` holds unloaded rows or fewer rows than `totalRowCount`. */
export function watchClientViewOverHoles(store: StoreApi<DataGridStoreState>): () => void {
  if (process.env.NODE_ENV === "production") return () => {};
  let warned = false;
  return store.subscribe((state, prev) => {
    if (warned) return;
    const sortChanged = state.sortMode !== "server" && state.sortState !== prev.sortState;
    const filterChanged = state.filterMode !== "server" && (state.filterState !== prev.filterState || state.filterJoin !== prev.filterJoin);
    if (!sortChanged && !filterChanged) return;
    if (!hasHole(state.data) && !(state.totalRowCount != null && state.totalRowCount > state.data.length)) return;
    warned = true;
    warnDev(
      'a client sort or filter changed while data holds unloaded rows or fewer rows than totalRowCount. The client cannot sort or filter rows it has not fetched; use sortMode="server" and filterMode="server" and send the sort and filter to your backend.',
    );
  });
}
