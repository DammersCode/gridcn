"use client";

import { useMemo, useSyncExternalStore } from "react";
import { isMacPlatform } from "./platform";
import { formatShortcut } from "./shortcut-label";
import { useOptionalDataGridLabels } from "../store/hooks";

const subscribeNever = () => () => {};
const serverIsMac = () => false;

/**
 * The key labels of `binding` ("mod+shift+z"): word names (`["Ctrl", "Shift", "Z"]`) during server
 * rendering and hydration, then glyphs on macOS (`["⌘", "⇧", "Z"]`), so the HTML always hydrates.
 * Inside a grid, `labels.keybindings.keys` names the keys.
 */
export function useShortcutLabel(binding: string): string[] {
  const isMac = useSyncExternalStore(subscribeNever, isMacPlatform, serverIsMac);
  const keys = useOptionalDataGridLabels()?.keybindings.keys;
  return useMemo(() => formatShortcut(binding, isMac, keys), [binding, isMac, keys]);
}
