import type { StoreApi } from "zustand/vanilla";
import type { DataGridStoreState } from "../store/types";

type Store = StoreApi<DataGridStoreState>;
type Sizes = { observer: ResizeObserver; callbacks: Map<Element, () => void> };

const sizesByGrid = new WeakMap<object, Sizes>();

/** Calls `onResize` on each size change of `element`; one ResizeObserver per grid serves every measured row. Returns the cleanup. */
export function observeSize(storeApi: Store, element: Element, onResize: () => void): () => void {
  let sizes = sizesByGrid.get(storeApi);
  if (!sizes) {
    const callbacks = new Map<Element, () => void>();
    sizes = { callbacks, observer: new ResizeObserver((entries) => entries.forEach((entry) => callbacks.get(entry.target)?.())) };
    sizesByGrid.set(storeApi, sizes);
  }
  const { observer, callbacks } = sizes;
  callbacks.set(element, onResize);
  observer.observe(element);
  return () => {
    callbacks.delete(element);
    observer.unobserve(element);
  };
}

/** A reporter whose reports of one tick reach `flush` in one call per grid. */
export function batchedReports(flush: (storeApi: Store, reports: ReadonlyMap<string, number>) => void): (storeApi: Store, rowId: string, px: number) => void {
  const pending = new WeakMap<object, Map<string, number>>();
  return (storeApi, rowId, px) => {
    const batch = pending.get(storeApi);
    if (batch) {
      batch.set(rowId, px);
      return;
    }
    const next = new Map([[rowId, px]]);
    pending.set(storeApi, next);
    queueMicrotask(() => {
      pending.delete(storeApi);
      flush(storeApi, next);
    });
  };
}
