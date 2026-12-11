"use client";

import { useLayoutEffect, useMemo, useState, type ComponentType } from "react";
import type { DataGridFindReplaceLabels, DataGridPlugin, DeepPartialLabels, GateContext } from "@/registry/default/blocks/data-grid/data-grid";
import { FindReplacePanel, type PanelStore } from "./find-replace-panel";
import type { PanelOptions } from "./find-replace-panel";
import type { ReplaceOptions, ReplacePlan } from "./plan-replace";

/** The options of `useDataGridFindReplace`. */
export type UseDataGridFindReplaceOptions = Pick<ReplaceOptions, "scope" | "replaceAllLimit"> & {
  /**
   * Runs after the plan is built and before it is written. Return the plan to write (it can add, drop, or
   * change patches), or `false` to cancel. The returned plan can hold at most `replaceAllLimit` patches;
   * more cancels the replace. A string patch value for a cell that holds a non-string (a number cell, say) runs through the column's `fromText`; an unparseable one is skipped. Every other value is written as given. Each patch still goes through the column's `validate`.
   * A patched row that changes or goes away, a `readOnly` grid, or an open cell editor also cancels. `signal` aborts when the find text, the replacement, or an option changes, a newer replace starts, or the panel closes; a late answer is dropped.
   */
  processReplace?: ((payload: { plan: ReplacePlan; /** @deprecated Read `ctx.signal`; removed in 3.0. */ signal: AbortSignal }, ctx: GateContext) => ReplacePlan | false | Promise<ReplacePlan | false>) | undefined;
  /** Merged into the class list of the panel root. */
  className?: string | undefined;
  /**
   * `"loaded"` (default) steps through the matches of the loaded rows. `"result"` states that the server narrows the result by `spec.searchText`:
   * the count line shows the size of the result, and Next and Previous go on into rows that are not loaded (scroll scrolls there, pages asks for the next page).
   * Replace and Replace all stay on loaded rows. A grid that holds every row behaves the same in both.
   */
  findScope?: "loaded" | "result" | undefined;
  /** Overrides the strings of the panel. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridFindReplaceLabels> | undefined;
};

/** What `useDataGridFindReplace` returns. */
export type UseDataGridFindReplaceResult = {
  /** One entry of the grid's `plugins` prop: the panel, the `openFindReplace` and `openFind` commands, and their `shift+alt+Enter` and `mod+f` bindings. */
  plugin: DataGridPlugin<unknown>;
  /** Opens the panel; `"find"` (default, as Mod+F) hides the Replace field until the user expands it, `"replace"` shows it. */
  open: (mode?: "find" | "replace") => void;
  close: () => void;
};

function createPanelStore(initialOptions: PanelOptions): PanelStore {
  const listeners = new Set<() => void>();
  let state: { open: boolean; mode: "find" | "replace"; openCount: number } = { open: false, mode: "replace", openCount: 0 };
  let options = initialOptions;
  return {
    getOptions: () => options,
    setOptions(next) {
      const classNameChanged = options.className !== next.className || options.findScope !== next.findScope;
      options = next;
      if (!classNameChanged) return;
      state = { ...state };
      listeners.forEach((listener) => listener());
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open(mode) {
      state = { open: true, mode, openCount: state.openCount + 1 };
      listeners.forEach((listener) => listener());
    },
    setMode(mode) {
      if (!state.open || state.mode === mode) return;
      state = { ...state, mode };
      listeners.forEach((listener) => listener());
    },
    close() {
      if (!state.open) return;
      state = { ...state, open: false };
      listeners.forEach((listener) => listener());
    },
  };
}

/**
 * Find and replace for a grid: a panel with Find and Replace fields that shares the quick search
 * (highlights, next/previous) and writes through each column's text codec as one undoable change.
 * Pass `plugin` in the grid's `plugins`; `shift+alt+Enter` opens it with Replace and `mod+f` opens it with Find only.
 */
export function useDataGridFindReplace(options: UseDataGridFindReplaceOptions = {}): UseDataGridFindReplaceResult {
  const [panelStore] = useState(() => createPanelStore(options));
  useLayoutEffect(() => {
    panelStore.setOptions(options);
  });

  const plugin = useMemo<DataGridPlugin<unknown>>(() => {
    const Mount: ComponentType = function FindReplaceMount() {
      return <FindReplacePanel panelStore={panelStore} />;
    };
    return {
      name: "find-replace",
      Mount,
      commands: {
        openFindReplace: {
          run: (ctx) => panelStore.open(ctx.readOnly ? "find" : "replace"),
        },
        openFind: {
          run: () => panelStore.open("find"),
        },
      },
      keymap: { openFindReplace: ["shift+alt+Enter"], openFind: ["mod+f"] },
    };
  }, [panelStore]);

  return useMemo(
    () => ({ plugin, open: (mode = "find") => panelStore.open(mode), close: () => panelStore.close() }),
    [plugin, panelStore],
  );
}
