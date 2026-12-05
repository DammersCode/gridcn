import type { GridAction, Keymap } from "../types";
import { at } from "../lib/typed";

/**
 * Default keyboard bindings. `mod` resolves to Cmd on
 * macOS, Ctrl elsewhere; `ctrl` is the literal physical Ctrl key on every platform (used where
 * Cmd is reserved by the OS, e.g. Ctrl+Space vs. macOS Spotlight). Consumers can
 * override/extend via the `keymap` prop.
 */
export const DEFAULT_KEYMAP: Keymap = {
  // first, so they win a tie with edit and the arrows; the grid offers them on a group row and in the tree column
  toggleGroupRow: ["Enter", " "],
  expandGroupRow: ["ArrowRight"],
  collapseGroupRow: ["ArrowLeft"],
  moveUp: ["ArrowUp"],
  moveDown: ["ArrowDown"],
  moveLeft: ["ArrowLeft"],
  moveRight: ["ArrowRight"],
  // Alt+Arrow moves the active cell but retains the selection.
  moveUpKeepSelection: ["alt+ArrowUp"],
  moveDownKeepSelection: ["alt+ArrowDown"],
  moveLeftKeepSelection: ["alt+ArrowLeft"],
  moveRightKeepSelection: ["alt+ArrowRight"],
  // Excel's Ctrl+Backspace
  scrollActiveIntoView: ["mod+Backspace"],
  moveRowStart: ["Home"],
  moveRowEnd: ["End"],
  jumpUp: ["mod+ArrowUp"],
  jumpDown: ["mod+ArrowDown"],
  jumpLeft: ["mod+ArrowLeft"],
  jumpRight: ["mod+ArrowRight"],
  moveFirstCell: ["mod+Home"],
  moveLastCell: ["mod+End"],
  pageUp: ["PageUp"],
  pageDown: ["PageDown"],
  extendUp: ["shift+ArrowUp"],
  extendDown: ["shift+ArrowDown"],
  extendLeft: ["shift+ArrowLeft"],
  extendRight: ["shift+ArrowRight"],
  extendJumpUp: ["mod+shift+ArrowUp"],
  extendJumpDown: ["mod+shift+ArrowDown"],
  extendJumpLeft: ["mod+shift+ArrowLeft"],
  extendJumpRight: ["mod+shift+ArrowRight"],
  extendFirstCell: ["mod+shift+Home"],
  extendLastCell: ["mod+shift+End"],
  // no-op without a row check: the key passes through
  extendRowsToStart: ["shift+Home"],
  extendRowsToEnd: ["shift+End"],
  extendRowsPageUp: ["shift+PageUp"],
  extendRowsPageDown: ["shift+PageDown"],
  selectRow: ["shift+ "],
  // literal ctrl (not mod): Cmd+Space is Spotlight on macOS, so the physical Ctrl key is bound here
  selectColumn: ["ctrl+ "],
  selectAll: ["mod+a"],
  toggleRow: ["ctrl+shift+ "],
  // mod+shift+letter chords are browser shortcuts (DevTools, tab search, add-ons) and Ctrl+Alt is AltGr on Windows; no browser binds Ctrl+Shift+Enter
  toggleAllRows: ["mod+shift+Enter"],
  // alt+ArrowDown is moveDownKeepSelection and Shift+F10 opens the cell context menu
  openColumnMenu: ["shift+alt+ArrowDown"],
  // Alt+Arrow produces no character on any layout, so it never collides with AltGr
  openColumnFilter: ["shift+alt+ArrowUp"],
  // adds the column as a further sort level, like Shift+click on its header; the arrow chords of GNOME and Intel drivers are avoided
  addSort: ["mod+shift+alt+PageDown"],
  focusSearch: ["mod+f"],
  edit: ["Enter", "F2", " "],
  cancel: ["Escape"],
  clearContents: ["Delete", "Backspace"],
  // mod+shift+i/d/c/j/k/m are real devtools/bookmark-manager browser-chrome shortcuts a page
  // can't reliably preventDefault against; f/x are unreserved in Chrome/Edge/Firefox/Safari.
  insertRowBelow: ["mod+shift+f"],
  duplicateRow: ["mod+shift+x"],
  // Sheets/Excel chords (Ctrl+Alt+=/-, Ctrl+Shift+=, Ctrl+-) hit AltGr or non-preventable browser zoom; u/Backspace don't.
  insertRowAbove: ["mod+shift+u"],
  deleteRows: ["mod+shift+Backspace"],
  // shift+alt+Arrow opens the header menu and filter; PageUp/PageDown with shift+alt is unbound in the browsers and OSes, and Alt alone never forms AltGr
  moveRowsUp: ["shift+alt+PageUp"],
  moveRowsDown: ["shift+alt+PageDown"],
  // shift+alt+Arrow/Home/End: Alt alone never forms AltGr and no browser binds these
  moveColumnTowardStart: ["shift+alt+ArrowLeft"],
  moveColumnTowardEnd: ["shift+alt+ArrowRight"],
  widenColumn: ["shift+alt+End"],
  narrowColumn: ["shift+alt+Home"],
  // the common data grid chord for a detail panel; alt+Enter is openLink
  toggleDetail: ["mod+Enter"],
  openLink: ["alt+Enter"],
  // Shift+F10 has no native menu on macOS; Windows and Linux open the same menu. The ContextMenu key stays native.
  openCellMenu: ["shift+F10"],
};

/**
 * Every built-in action name — the `DEFAULT_KEYMAP` keys plus `typeToReplace`, which has no default
 * binding (the implicit printable-key fallback) but is still shadowable by a `commands` entry.
 */
export const BUILTIN_ACTIONS: readonly GridAction[] = [...(Object.keys(DEFAULT_KEYMAP) as GridAction[]), "typeToReplace"]; // Object.keys returns string[] for a keyed record
const BUILTIN_ACTION_SET: ReadonlySet<string> = new Set(BUILTIN_ACTIONS);

/** Whether `name` is one of {@link BUILTIN_ACTIONS}. */
export function isBuiltInAction(name: string): name is GridAction {
  return BUILTIN_ACTION_SET.has(name);
}

/**
 * Content equality for `keymap` props: the same action keys and the same binding strings in the
 * same order. An inline `keymap={{ … }}` literal is a fresh object each render, so identity alone
 * would churn `state.keymap` and the interaction memos that key on it.
 */
export function keymapContentEqual(a: Keymap | undefined, b: Keymap | undefined): boolean {
  const ka = a ? Object.keys(a) : [];
  const kb = b ? Object.keys(b) : [];
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const key = at(ka, i) as GridAction; // the keymap keys are GridActions
    if (key !== kb[i]) return false;
    const ba = a?.[key] ?? [];
    const bb = b?.[key] ?? [];
    if (ba.length !== bb.length) return false;
    for (let j = 0; j < ba.length; j++) if (ba[j] !== bb[j]) return false;
  }
  return true;
}
