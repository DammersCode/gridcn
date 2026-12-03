import type { Keymap } from "@/registry/default/blocks/data-grid/data-grid";

export const FILL_KEYMAP: Keymap = {
  fillDown: ["mod+d"],
  fillRight: ["mod+r"],
  // shift+alt+letter: Alt alone never forms AltGr
  fillSeriesDown: ["shift+alt+d"],
  fillSeriesRight: ["shift+alt+r"],
};
