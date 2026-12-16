"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { emitAddonError, type DataGridReadState, type useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { MAX_DOCUMENT_LENGTH, emptyViewsDocument, parseViewDocument, viewStateKey, type DataGridViewState, type DataGridViewsDocument, type ViewColumns } from "./view-state";
import type { DataGridViewsStorage } from "./view-storage";

type Ref<T> = { current: T };
type StoreApi = ReturnType<typeof useDataGridStoreApi>;
type FailedKind = "load" | "save" | null;

/** The latest options and columns of `useDataGridViews`, read by its callbacks at call time. */
export type ViewsLatest = {
  columnMap: ViewColumns;
  knownColumns: ViewColumns;
  onValueChange: ((id: string | null) => void) | undefined;
  onError: ((event: GridErrorEvent) => void) | undefined;
  value: string | null | undefined;
  enableDefaultView: boolean;
  defaultValue: string | null | undefined;
  /** The name of an imported view whose file and options name none. */
  importedName: string;
};

export function useViewsErrors(storeApi: StoreApi, latest: Ref<ViewsLatest>) {
  const [error, setError] = useState<unknown>(null);
  const [failed, setFailed] = useState<FailedKind>(null);
  const failedRef = useRef<FailedKind>(null);
  const retryRef = useRef(() => {});

  const reportError = useCallback(
    (kind: "load" | "save", cause: unknown) => {
      failedRef.current = kind;
      setError(cause);
      setFailed(kind);
      const { onError } = latest.current;
      const labels = storeApi.getState().labels.views;
      emitAddonError(onError, storeApi, { code: kind === "load" ? "views-load-failed" : "views-save-failed", message: kind === "load" ? labels.loadFailed : labels.saveFailed, error: cause, retry: () => retryRef.current() });
    },
    [storeApi, latest],
  );

  const clearError = useCallback(() => {
    failedRef.current = null;
    setError(null);
    setFailed(null);
  }, []);

  return { error, failed, failedRef, retryRef, reportError, clearError };
}

export function useViewsSaves(storage: DataGridViewsStorage, reportError: (kind: "load" | "save", cause: unknown) => void, clearError: () => void) {
  const [document, setDocument] = useState<DataGridViewsDocument | null>(null);
  const documentRef = useRef<DataGridViewsDocument | null>(null);
  const [saving, setSaving] = useState(false);
  const pendingSaveRef = useRef<DataGridViewsDocument | null>(null);
  const savingRef = useRef(false);
  const storageRef = useRef(storage);
  useLayoutEffect(() => {
    storageRef.current = storage;
  });

  const flushSaves = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    while (pendingSaveRef.current) {
      const next = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (JSON.stringify(next).length > MAX_DOCUMENT_LENGTH) {
        reportError("save", new Error("The saved views are too large to store"));
        continue;
      }
      try {
        await storageRef.current.save(next);
        clearError();
      } catch (cause) {
        reportError("save", cause);
      }
    }
    savingRef.current = false;
    setSaving(false);
  }, [clearError, reportError]);

  const commit = useCallback(
    (next: DataGridViewsDocument) => {
      documentRef.current = next;
      setDocument(next);
      pendingSaveRef.current = next;
      void flushSaves();
    },
    [flushSaves],
  );

  return { document, setDocument, documentRef, saving, pendingSaveRef, savingRef, storageRef, flushSaves, commit };
}

type ViewsLoad = Pick<ReturnType<typeof useViewsSaves>, "setDocument" | "documentRef" | "pendingSaveRef" | "savingRef" | "storageRef"> &
  Pick<ReturnType<typeof useViewsErrors>, "reportError" | "clearError"> & {
    storageKey: string | undefined;
    loadAttempt: number;
    loaded: boolean;
    storeApi: StoreApi;
    latest: Ref<ViewsLatest>;
    appliedIdRef: Ref<string | null | undefined>;
    setInternalActiveId: Dispatch<SetStateAction<string | null>>;
    readState: () => DataGridViewState;
    gridViewState: (s: DataGridReadState) => DataGridViewState;
    applyState: (state: DataGridViewState) => void;
    setActive: (id: string | null) => void;
    notify: (id: string | null) => void;
  };

/** Loads the stored views on mount, on a new storage key, and on retry, then follows the change events of the storage. */
export function useViewsLoad(ctx: ViewsLoad): void {
  const { storageKey, loadAttempt, loaded, storeApi, latest, appliedIdRef, setInternalActiveId, setDocument, documentRef, pendingSaveRef, savingRef, storageRef, readState, gridViewState, applyState, setActive, notify, reportError, clearError } = ctx;
  const loadedKeyRef = useRef(storageKey);
  useEffect(() => {
    const controller = new AbortController();
    documentRef.current = null;
    setDocument(null);
    if (loadedKeyRef.current !== storageKey) {
      loadedKeyRef.current = storageKey;
      appliedIdRef.current = undefined;
      if (latest.current.value === undefined) setInternalActiveId(null);
      notify(null);
    }
    const load = async () => {
      let raw: unknown;
      try {
        raw = await storageRef.current.load({ signal: controller.signal });
      } catch (cause) {
        if (!controller.signal.aborted) reportError("load", cause);
        return;
      }
      if (controller.signal.aborted) return;
      const parsed = raw == null ? emptyViewsDocument() : parseViewDocument(raw);
      if (!parsed) {
        reportError("load", new Error("The saved views are in an unknown format"));
        return;
      }
      documentRef.current = parsed;
      setDocument(parsed);
      clearError();
      const { value: controlled, defaultValue: seed, enableDefaultView: useDefault } = latest.current;
      const untouched = viewStateKey(readState()) === viewStateKey(gridViewState(storeApi.getInitialState()));
      const view = useDefault && controlled === undefined && seed === undefined && untouched ? parsed.views.find((v) => v.id === parsed.defaultViewId) : undefined;
      if (view) {
        applyState(view.state);
        setActive(view.id);
      }
    };
    // a microtask lets a StrictMode remount abort this run before it sends a request
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load();
    });
    return () => controller.abort();
  }, [storageKey, loadAttempt, storeApi, readState, applyState, setActive, notify, reportError, clearError, documentRef, setDocument, appliedIdRef, latest, setInternalActiveId, storageRef, gridViewState]);

  useEffect(() => {
    if (!loaded) return;
    const controller = new AbortController();
    const unsubscribe = storageRef.current.subscribe?.(() => {
      if (savingRef.current || pendingSaveRef.current) return;
      void (async () => {
        let raw: unknown;
        try {
          raw = await storageRef.current.load({ signal: controller.signal });
        } catch (cause) {
          if (!controller.signal.aborted) reportError("load", cause);
          return;
        }
        if (controller.signal.aborted || savingRef.current || pendingSaveRef.current) return;
        const parsed = raw == null ? emptyViewsDocument() : parseViewDocument(raw);
        if (!parsed) return;
        documentRef.current = parsed;
        setDocument(parsed);
        const activeId = (latest.current.value !== undefined ? latest.current.value : appliedIdRef.current) ?? null;
        if (activeId !== null && !parsed.views.some((view) => view.id === activeId)) setActive(null);
      })();
    });
    return () => {
      controller.abort();
      unsubscribe?.();
    };
  }, [loaded, reportError, setActive, storageRef, savingRef, pendingSaveRef, documentRef, setDocument, latest, appliedIdRef]);
}
