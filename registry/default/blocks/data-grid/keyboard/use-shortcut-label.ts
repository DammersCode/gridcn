"use client";

import { use, useMemo, useSyncExternalStore } from "react";
import { isMacPlatform } from "./platform";
import { formatShortcut } from "./shortcut-label";
import { DataGridStoreContext } from "../store/store-context";

const subscribeNever = () => () => {};
const serverIsMac = () => false;

/**
 * The key labels of `binding` ("mod+shift+z"): word names (`["Ctrl", "Shift", "Z"]`) during server
 * rendering and hydration, then glyphs on macOS (`["⌘", "⇧", "Z"]`), so the HTML always hydrates.
 * Inside a grid, `labels.keybindings.keys` names the keys.
 */
export function useShortcutLabel(binding: string): string[] {
  const isMac = useSyncExternalStore(subscribeNever, isMacPlatform, serverIsMac);
  // the store context, not the store hooks: those import the provider, which imports this file
  const store = use(DataGridStoreContext);
  const keysOf = () => store?.getState().labels.keybindings.keys;
  const keys = useSyncExternalStore(store ? store.subscribe : subscribeNever, keysOf, keysOf);
  return useMemo(() => formatShortcut(binding, isMac, keys), [binding, isMac, keys]);
}
