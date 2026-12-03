import type { Keymap } from "@/registry/default/blocks/data-grid/data-grid";

export const FILL_KEYMAP: Keymap = {
  fillDown: ["mod+d"],
  fillRight: ["mod+r"],
  // Enter has no character: Option+letter types one on macOS and breaks the match, and Alt+Shift+letter is a Firefox access key
  fillSeriesDown: ["mod+alt+Enter"],
  fillSeriesRight: ["mod+shift+alt+Enter"],
};
