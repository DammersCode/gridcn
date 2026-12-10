"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import { MAX_VIEWS, MAX_VIEW_FILE_LENGTH, cleanViewName, parseViewFile, serializeViewFile, type DataGridView, type DataGridViewState, type DataGridViewsDocument } from "./view-state";
import type { ViewsLatest } from "./use-views-storage";
import type { ImportViewResult } from "./use-data-grid-views";

type ViewActions = {
  documentRef: { current: DataGridViewsDocument | null };
  latest: { current: ViewsLatest };
  commit: (next: DataGridViewsDocument) => void;
  readSavableState: () => DataGridViewState | null;
  setApplied: Dispatch<SetStateAction<DataGridViewState | null>>;
  applyState: (state: DataGridViewState) => void;
  setActive: (id: string | null) => void;
  activeIdNow: () => string | null;
};

function createViewId(): string {
  return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Saves, updates, renames, and deletes views, and sets the default view. */
export function useViewEdits(ctx: ViewActions) {
  const { documentRef, commit, readSavableState, setApplied, setActive, activeIdNow } = ctx;
  const saveView = useCallback(
    (name: string) => {
      const current = documentRef.current;
      const clean = cleanViewName(name);
      if (!current || clean === "" || current.views.length >= MAX_VIEWS) return null;
      const state = readSavableState();
      if (!state) return null;
      const view: DataGridView = { id: createViewId(), name: clean, state };
      commit({ ...current, views: [...current.views, view] });
      setApplied(view.state);
      setActive(view.id);
      return view;
    },
    [commit, readSavableState, setActive, documentRef, setApplied],
  );

  const updateView = useCallback(
    (id?: string) => {
      const current = documentRef.current;
      const targetId = id ?? activeIdNow();
      if (!current || !targetId || !current.views.some((v) => v.id === targetId)) return false;
      const state = readSavableState();
      if (!state) return false;
      commit({ ...current, views: current.views.map((v) => (v.id === targetId ? { ...v, state } : v)) });
      if (targetId === activeIdNow()) setApplied(state);
      return true;
    },
    [activeIdNow, commit, readSavableState, documentRef, setApplied],
  );

  const renameView = useCallback(
    (id: string, name: string) => {
      const current = documentRef.current;
      const clean = cleanViewName(name);
      if (!current || clean === "" || !current.views.some((v) => v.id === id)) return false;
      commit({ ...current, views: current.views.map((v) => (v.id === id ? { ...v, name: clean } : v)) });
      return true;
    },
    [commit, documentRef],
  );

  const deleteView = useCallback(
    (id: string) => {
      const current = documentRef.current;
      if (!current || !current.views.some((v) => v.id === id)) return false;
      commit({ ...current, views: current.views.filter((v) => v.id !== id), defaultViewId: current.defaultViewId === id ? null : current.defaultViewId });
      if (activeIdNow() === id) setActive(null);
      return true;
    },
    [activeIdNow, commit, setActive, documentRef],
  );

  const setDefaultView = useCallback(
    (id: string | null) => {
      const current = documentRef.current;
      if (!current || (id !== null && !current.views.some((v) => v.id === id))) return false;
      commit({ ...current, defaultViewId: id });
      return true;
    },
    [commit, documentRef],
  );

  return { saveView, updateView, renameView, deleteView, setDefaultView };
}

/** Exports a view as JSON text and imports one as a new active view. */
export function useViewTransfer(ctx: ViewActions) {
  const { documentRef, latest, commit, applyState, setActive, activeIdNow } = ctx;
  const exportView = useCallback(
    (id?: string) => {
      const targetId = id ?? activeIdNow();
      const view = documentRef.current?.views.find((v) => v.id === targetId);
      if (!view) return null;
      const text = serializeViewFile(view);
      return text.length > MAX_VIEW_FILE_LENGTH ? null : text;
    },
    [activeIdNow, documentRef],
  );

  const importView = useCallback(
    (text: string, importOptions?: { name?: string | undefined }): ImportViewResult => {
      const current = documentRef.current;
      if (!current) return { ok: false, reason: "loading" };
      if (current.views.length >= MAX_VIEWS) return { ok: false, reason: "limit" };
      const parsed = parseViewFile(text, latest.current.columnMap);
      if (!parsed.ok) return parsed;
      // a view with a blank name is dropped on the next load, so a blank label must not produce one
      const view: DataGridView = { id: createViewId(), name: parsed.name || cleanViewName(importOptions?.name) || cleanViewName(latest.current.importedName) || "View", state: parsed.state };
      commit({ ...current, views: [...current.views, view] });
      applyState(view.state);
      setActive(view.id);
      return { ok: true, view, dropped: parsed.dropped };
    },
    [applyState, commit, setActive, documentRef, latest],
  );

  return { exportView, importView };
}
