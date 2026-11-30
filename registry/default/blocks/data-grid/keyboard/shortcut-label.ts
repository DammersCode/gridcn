import { isMacPlatform } from "./platform";

const ARROW_GLYPHS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/** Formats one binding segment (`mod`, `shift`, `z`, `ArrowUp`, space) as a display token — modifier glyphs on Apple, words elsewhere, named by `keys` (`labels.keybindings.keys`); arrows are glyphs everywhere. */
export function formatShortcutToken(segment: string, isMac: boolean = isMacPlatform(), keys: Partial<Record<string, string>> = {}): string {
  const name = (key: string) => keys[key] ?? key;
  if (segment === "mod") return isMac ? "⌘" : name("Ctrl");
  if (segment === "ctrl") return name("Ctrl");
  if (segment === "shift") return isMac ? "⇧" : name("Shift");
  if (segment === "alt") return isMac ? "⌥" : name("Alt");
  if (segment === " ") return name("Space");
  const arrowGlyph = ARROW_GLYPHS[segment];
  if (arrowGlyph !== undefined) return arrowGlyph;
  return segment.length === 1 ? segment.toUpperCase() : name(segment);
}

/**
 * Formats a binding string (`mod+shift+z`) to ordered display tokens — `["⌘", "⇧", "Z"]` on Apple,
 * `["Ctrl", "Shift", "Z"]` elsewhere. `isMac` defaults to {@link isMacPlatform}; `keys`
 * (`labels.keybindings.keys`) names the keys, such as `{ Ctrl: "Strg" }`.
 */
export function formatShortcut(binding: string, isMac: boolean = isMacPlatform(), keys?: Partial<Record<string, string>>): string[] {
  return binding.split("+").map((segment) => formatShortcutToken(segment, isMac, keys));
}
