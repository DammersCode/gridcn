import type { DataGridStoreState } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type WarnOnce = (key: string, message: string) => void;

/** Dev-warns once per grid when a sort or filter change lands on a server-mode part that no `onSortStateChange` or `onFilterStateChange` handles, so no request carries it. */
export function warnUnhandledServerSpec(state: DataGridStoreState, prev: DataGridStoreState, warn: WarnOnce): void {
  if (process.env.NODE_ENV === "production") return;
  if (state.sortState !== prev.sortState && state.sortMode === "server" && state.onSortStateChange === undefined) {
    warn("unhandled server sort", 'the sort changed, but sortMode is "server" (totalRowCount sets it by default) and nothing handles onSortStateChange, so no request carries it and the rows keep their order. Pass onSortStateChange and sortState to your fetch, or set sortMode="client"');
  }
  if (state.filterState !== prev.filterState && state.filterMode === "server" && state.onFilterStateChange === undefined) {
    warn("unhandled server filter", 'the filters changed, but filterMode is "server" (totalRowCount sets it by default) and nothing handles onFilterStateChange, so no request carries them and the rows stay. Pass onFilterStateChange and filterState to your fetch, or set filterMode="client"');
  }
}
