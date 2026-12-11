import type { GridAction, Keymap } from "../types";
import { warnDevOnce } from "../is-dev";
import { bindingSignature, isDefaultBinding } from "./match-keymap";
import { isMacPlatform } from "./platform";
import { DEFAULT_KEYMAP } from "./default-keymap";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * Key tokens for keymap binding strings (the last `+`-separated part). Letters are lowercase
 * in bindings; matching is case-insensitive. The space bar is the literal `" "` (`KeyboardEvent.key`
 * is `" "`; `"Space"` never matches it). The literal plus key is absent: the parser reads the
 * last `+` as the separator (see `parseBinding`).
 */
export type LetterKey =
  | "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j"
  | "k" | "l" | "m" | "n" | "o" | "p" | "q" | "r" | "s" | "t"
  | "u" | "v" | "w" | "x" | "y" | "z";

/** A digit key. */
export type NumberKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

/** A function key, `F1` to `F24`. */
export type FunctionKey =
  | "F1" | "F2" | "F3" | "F4" | "F5" | "F6" | "F7" | "F8" | "F9"
  | "F10" | "F11" | "F12" | "F13" | "F14" | "F15" | "F16" | "F17" | "F18" | "F19"
  | "F20" | "F21" | "F22" | "F23" | "F24";

/** An arrow, `Home`, `End`, `PageUp`, or `PageDown`. */
export type NavigationKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End" | "PageUp" | "PageDown";

/** `Enter`, `Escape`, `Tab`, `Backspace`, or `Delete`. */
export type EditingKey = "Enter" | "Escape" | "Tab" | "Backspace" | "Delete";

/** A printable character other than a letter, a digit, or `+`. */
export type PunctuationKey =
  | "/" | "[" | "]" | "\\" | "=" | "-" | "," | "." | ";" | "`" | "'"
  | "?" | "!" | "@" | "#" | "$" | "%" | "^" | "&" | "*" | "(" | ")"
  | "_" | "{" | "}" | "|" | ":" | '"' | "<" | ">" | "~";

/** The key of a binding: its last `+`-separated part. */
export type KeyPart = LetterKey | NumberKey | FunctionKey | NavigationKey | EditingKey | PunctuationKey | " ";

/** Canonical modifier prefixes (see the union's order); `mod` + `ctrl` is excluded because the matcher's `ctrl` path ignores `mod`. */
export type ModifierPrefix =
  | "mod" | "ctrl" | "shift" | "alt"
  | "mod+shift" | "mod+alt" | "ctrl+shift" | "ctrl+alt" | "shift+alt"
  | "mod+shift+alt" | "ctrl+shift+alt";

/**
 * A keymap binding string: a canonical-order modifier prefix plus a key. `(string & {})` keeps
 * arbitrary strings assignable (exotic keys still compile) while IntelliSense lists the valid
 * combinations; invalid bindings warn in development (see {@link validateKeymap}).
 */
export type KeyBinding = KeyPart | `${ModifierPrefix}+${KeyPart}` | (string & {});

const MODIFIER_TOKENS: readonly string[] = ["mod", "ctrl", "shift", "alt"];

// Stable W3C key values, exact case; IME states (Dead/Process/Unidentified) and modifier values stay excluded.
const STABLE_NAMED_KEYS: readonly string[] = [
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
  "Enter", "Escape", "Tab", "Backspace", "Delete", "Insert", "Clear", "Help",
  "CapsLock", "NumLock", "ScrollLock", "Pause", "PrintScreen", "ContextMenu",
  "Execute", "Menu", "Suspend", "EraseEOL", "Again", "Accept", "Redo", "Undo", "Props", "Select",
  "BrowserBack", "BrowserForward", "BrowserHome", "BrowserFavorites", "BrowserSearch",
  "BrowserRefresh", "BrowserStop",
  "MediaPlayPause", "MediaStop", "MediaTrackNext", "MediaTrackPrevious",
  "AudioVolumeUp", "AudioVolumeDown", "AudioVolumeMute",
  "LaunchMail", "LaunchApplication1", "LaunchApplication2", "LaunchApplication3",
  "LaunchCalendar", "LaunchCommunications", "LaunchControlPanel", "LaunchFileManager",
  "LaunchMediaPlayer", "LaunchMusicPlayer", "LaunchPhone", "LaunchScreenSaver",
  "LaunchWebBrowser", "LaunchWebCam", "LaunchTerminal",
  "Power", "Sleep", "Eject", "WakeUp",
  "Convert", "NonConvert", "Hiragana", "Katakana", "HangulMode", "Hangul", "HanjaMode", "Hanja",
  "KanaMode", "Zenkaku", "Hankaku", "ZenkakuHankaku",
];

const NAMED_KEYS: ReadonlySet<string> = new Set([
  ...STABLE_NAMED_KEYS,
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
]);

// Same class as is-printable-key.ts: single code points the matcher can hit via `KeyboardEvent.key`.
const SINGLE_CODE_POINT = /[\p{L}\p{N}\p{S}\p{P}]/u;

const REPEATED_MODIFIER_ISSUE = "repeats modifier";

/** Whether the matcher can hit `binding`: no issue except a repeated modifier, which still matches. */
export function bindingCanMatch(binding: string): boolean {
  return validateKeyBinding(binding).every((issue) => issue.startsWith(REPEATED_MODIFIER_ISSUE));
}

/** `keymap` without the bindings the matcher can never hit. */
export function withoutDeadBindings(keymap: Keymap): Keymap {
  const live: Keymap = {};
  for (const [action, bindings] of Object.entries(keymap) as [GridAction, string[] | undefined][]) { // Object.entries loses the key union of the keymap record
    // a default binding is valid by test, so a mount checks only the app and plugin bindings
    if (bindings) live[action] = bindings === DEFAULT_KEYMAP[action] ? bindings : bindings.filter(bindingCanMatch);
  }
  return live;
}

/**
 * Issues for one binding string; empty means valid. Accepts single code points (printable or
 * space, any case) and exact-case stable named keys — exactly what the matcher can hit; the
 * named-key set is a superset of `KeyPart`'s autocomplete vocabulary.
 */
export function validateKeyBinding(binding: string): string[] {
  const issues: string[] = [];
  const parts = binding.split("+");
  const key = parts.at(-1) ?? "";
  const modifiers = parts.slice(0, -1);

  for (const token of modifiers) {
    if (!token) issues.push("has an empty modifier part");
    else if (!MODIFIER_TOKENS.includes(token)) issues.push(`has unknown modifier "${token}"`);
  }
  const seen = new Set<string>();
  for (const token of modifiers) {
    if (!MODIFIER_TOKENS.includes(token)) continue;
    if (seen.has(token)) issues.push(`${REPEATED_MODIFIER_ISSUE} "${token}"`);
    seen.add(token);
  }

  if (!key) {
    issues.push("has no key after the last \"+\" (the plus key cannot be bound; use \"=\" or another key)");
  } else if (Array.from(key).length === 1) {
    if (key !== " " && !SINGLE_CODE_POINT.test(key)) issues.push(`key "${key}" is not a printable character`);
  } else if (!NAMED_KEYS.has(key)) {
    issues.push(`key "${key}" is not a known key name (named keys match exact case, e.g. "ArrowUp")`);
  }
  return issues;
}

/**
 * Warns in development for every invalid binding, once per unique `action:binding` — a typo
 * never matches at runtime, so it must not pass silently (the type's `(string & {})` escape
 * hatch cannot reject it).
 */
export function validateKeymap(keymap: Keymap): void {
  if (process.env.NODE_ENV === "production") return;
  for (const [action, bindings] of Object.entries(keymap)) {
    for (const binding of bindings ?? []) {
      const issues = validateKeyBinding(binding);
      if (!issues.length) continue;
      warnDevOnce(`keymap binding "${binding}" for action "${action}": ${issues.join("; ")}`);
    }
  }
}

/** One combo (modifier set + key) that two or more distinct actions bind. */
export type SharedKeymapBinding = {
  /** The first-seen binding string of the combo (modifier order as written). */
  binding: string;
  /** The distinct actions bound to the combo, in keymap entry order. */
  actions: readonly GridAction[];
  /** True when at least one binding of the combo is not a default binding of its action. */
  consumerInvolved: boolean;
};

/**
 * The combos of `keymap` bound to two or more distinct actions. The matcher resolves a shared
 * combo to ONE action, so the other bindings are dead; this list is what the dev warning reports.
 * Off macOS `ctrl` and `mod` both mean the Ctrl key, so they form one combo.
 */
export function sharedKeymapBindings(keymap: Keymap, isMac: boolean = isMacPlatform()): SharedKeymapBinding[] {
  const bySignature = new Map<string, { binding: string; actions: GridAction[]; consumerInvolved: boolean }>();
  for (const [action, bindings] of Object.entries(keymap) as [GridAction, string[] | undefined][]) { // Object.entries loses the key union of the keymap record
    if (!bindings) continue;
    for (const binding of bindings) {
      const signature = bindingSignature(binding, !isMac);
      const entry = bySignature.get(signature) ?? { binding, actions: [], consumerInvolved: false };
      if (!entry.actions.includes(action)) entry.actions.push(action);
      if (!isDefaultBinding(action, binding)) entry.consumerInvolved = true;
      bySignature.set(signature, entry);
    }
  }
  return [...bySignature.values()]
    .filter((e) => e.actions.length >= 2)
    .map((e) => ({ binding: e.binding, actions: e.actions, consumerInvolved: e.consumerInvolved }));
}

/**
 * Warns in development for every combo shared across two or more distinct actions that involves
 * at least one non-default binding, once per unique combo and action set. Shares between default
 * bindings stay silent.
 */
export function validateSharedBindings(keymap: Keymap, isMac: boolean = isMacPlatform()): void {
  if (process.env.NODE_ENV === "production") return;
  for (const shared of sharedKeymapBindings(keymap, isMac)) {
    if (!shared.consumerInvolved) continue;
    warnDevOnce(
      `keymap binding "${shared.binding}" is bound to multiple actions (${shared.actions.join(", ")}); the most specific binding wins; on a tie a keymap binding beats a default. Assign distinct combos to keep every action reachable.`,
    );
  }
}
