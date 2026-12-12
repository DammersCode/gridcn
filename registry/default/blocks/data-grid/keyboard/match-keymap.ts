import type { GridAction, Keymap } from "../types";
import { DEFAULT_KEYMAP } from "./default-keymap";

/** Parsed form of a binding string (see `Keymap` in ../types for the string format). */
export type ParsedBinding = {
  mod: boolean;
  /** Literal physical Ctrl key, distinct from `mod` (which is Cmd on mac); keymap-local extension for bindings like Ctrl+Space that must not resolve to Cmd on macOS. */
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
};

const KNOWN_MODIFIERS: ReadonlySet<string> = new Set(["mod", "ctrl", "shift", "alt"]);

/** Splits a binding string like "mod+shift+ArrowUp" into its modifier flags and key. */
export function parseBinding(binding: string): ParsedBinding {
  const parts = binding.split("+");
  // last part is always the key; a literal "+" key never occurs in this keymap
  const modifiers = parts.slice(0, -1);
  // an unknown modifier (a typo or a wrong case) leaves no key, so the binding never matches
  const key = modifiers.every((token) => KNOWN_MODIFIERS.has(token)) ? (parts[parts.length - 1] ?? "") : "";
  return {
    mod: modifiers.includes("mod"),
    ctrl: modifiers.includes("ctrl"),
    shift: modifiers.includes("shift"),
    alt: modifiers.includes("alt"),
    key,
  };
}

/** Minimal event shape the matcher needs; matches both DOM and synthetic KeyboardEvents. */
export type KeymapEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** Windows reports AltGr as Ctrl+Alt; `getModifierState("AltGraph")` tells it apart from a real Ctrl+Alt chord. */
  altGraph?: boolean | undefined;
  /** A raw `KeyboardEvent` carries AltGr here instead of in `altGraph`. */
  getModifierState?: ((key: string) => boolean) | undefined;
  /** Physical key (`KeyA`); a Ctrl or Cmd letter binding falls back to it when `key` is a non-ASCII letter and Alt is up. */
  code?: string | undefined;
};

function keysEqual(event: KeymapEvent, bindingKey: string): boolean {
  const eventKey = event.key;
  if (eventKey.length === 1 && bindingKey.length === 1) {
    if (eventKey.toLowerCase() === bindingKey.toLowerCase()) return true;
    // a key typing a non-ASCII letter (Cyrillic, Greek, Hebrew, also Turkish F ğ, BÉPO é) matches by place; all-ASCII layouts such as AZERTY never fall back
    return (event.ctrlKey || event.metaKey) && !event.altKey && /^[a-z]$/i.test(bindingKey) && eventKey.charCodeAt(0) > 0x7f && event.code === `Key${bindingKey.toUpperCase()}`;
  }
  return eventKey === bindingKey;
}

/** A punctuation key such as `?` needs Shift on some layouts and not on others; `event.key` already carries the result. */
function isShiftAgnosticKey(binding: ParsedBinding): boolean {
  return !binding.shift && /^[^\p{L}\p{N}\s]$/u.test(binding.key);
}

function matchesBinding(event: KeymapEvent, binding: ParsedBinding, isMac: boolean): boolean {
  if (!keysEqual(event, binding.key)) return false;
  if (event.shiftKey !== binding.shift && !isShiftAgnosticKey(binding)) return false;
  if (event.altKey !== binding.alt) return false;
  // Windows reports AltGr as Ctrl+Alt, so a Ctrl+Alt binding must not fire while the layout's AltGr is held
  if ((event.altGraph ?? event.getModifierState?.("AltGraph")) && binding.alt && (binding.ctrl || (binding.mod && !isMac))) return false;

  // literal ctrl: bypasses mod/Cmd resolution entirely, e.g. Ctrl+Space must stay Ctrl on mac
  if (binding.ctrl) {
    return event.ctrlKey && !event.metaKey;
  }

  const modPressed = isMac ? event.metaKey : event.ctrlKey;
  const otherPressed = isMac ? event.ctrlKey : event.metaKey;
  if (otherPressed) return false;
  if (modPressed !== binding.mod) return false;
  return true;
}

/**
 * Resolves a keyboard event to a `GridAction` using `keymap`, or null if unbound. `include`
 * limits the candidates to the actions it accepts. When several actions share a combo, the most
 * modifier-specific binding wins; on a tie a keymap binding that is not one of the action's
 * defaults beats a default, and a tie between two defaults keeps the earlier entry.
 * Each keymap object is parsed once; pass a new object after a change.
 */
export function matchKeymap(
  event: KeymapEvent,
  keymap: Keymap,
  isMac: boolean,
  include?: (action: GridAction) => boolean,
): GridAction | null {
  let best: CompiledBinding | null = null;

  for (const { action, bindings } of compileKeymap(keymap)) {
    if (include && !include(action)) continue;
    for (const binding of bindings) {
      if (!matchesBinding(event, binding.parsed, isMac)) continue;
      if (!best || binding.specificity > best.specificity || (binding.specificity === best.specificity && binding.consumer && !best.consumer)) best = binding;
    }
  }

  return best?.action ?? null;
}

type CompiledBinding = { action: GridAction; parsed: ParsedBinding; specificity: number; consumer: boolean };

const compiledKeymaps = new WeakMap<Keymap, readonly { action: GridAction; bindings: readonly CompiledBinding[] }[]>();

/** The bindings of `keymap`, parsed once per keymap object: the grid treats a keymap as read-only. */
function compileKeymap(keymap: Keymap): readonly { action: GridAction; bindings: readonly CompiledBinding[] }[] {
  const cached = compiledKeymaps.get(keymap);
  if (cached) return cached;
  const compiled = (Object.entries(keymap) as [GridAction, string[] | undefined][]).flatMap(([action, bindings]) => { // same Object.entries key loss
    if (!bindings) return [];
    return [{
      action,
      bindings: bindings.map((raw) => {
        const parsed = parseBinding(raw);
        const specificity = (parsed.mod ? 1 : 0) + (parsed.ctrl ? 1 : 0) + (parsed.shift ? 1 : 0) + (parsed.alt ? 1 : 0);
        return { action, parsed, specificity, consumer: !isDefaultBinding(action, raw) };
      }),
    }];
  });
  compiledKeymaps.set(keymap, compiled);
  return compiled;
}

/**
 * Canonical form of a binding: modifiers in fixed order and a lowercase single-character key.
 * With `ctrlIsMod`, `ctrl` and `mod` share one token (both mean the Ctrl key off macOS).
 */
export function bindingSignature(binding: string, ctrlIsMod = false): string {
  const parsed = parseBinding(binding);
  const key = parsed.key.length === 1 ? parsed.key.toLowerCase() : parsed.key;
  const mod = parsed.mod || (ctrlIsMod && parsed.ctrl);
  const ctrl = parsed.ctrl && !ctrlIsMod;
  return [mod ? "mod" : "", ctrl ? "ctrl" : "", parsed.shift ? "shift" : "", parsed.alt ? "alt" : "", key]
    .filter(Boolean)
    .join("+");
}

/** True when `binding` restates one of `action`'s `DEFAULT_KEYMAP` bindings (modifier order and key case aside). */
export function isDefaultBinding(action: keyof Keymap, binding: string): boolean {
  const defaults: readonly string[] | undefined = DEFAULT_KEYMAP[action];
  if (!defaults) return false;
  const signature = bindingSignature(binding);
  return defaults.some((d) => bindingSignature(d) === signature);
}
