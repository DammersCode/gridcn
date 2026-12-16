import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_WARNED_TEXTS, resetWarnDevOnce } from "../is-dev";
import { DEFAULT_KEYMAP } from "./default-keymap";
import { validateKeyBinding, validateKeymap, validateSharedBindings, withoutDeadBindings } from "./key-syntax";
import type { Keymap } from "../types";

describe("validateKeyBinding", () => {
  it("accepts every DEFAULT_KEYMAP binding", () => {
    for (const [action, bindings] of Object.entries(DEFAULT_KEYMAP)) {
      for (const binding of bindings ?? []) {
        expect(validateKeyBinding(binding), `binding ${binding} (action ${action})`).toEqual([]);
      }
    }
  });

  it.each([
    "Enter",
    "F2",
    " ",
    "a",
    "Z",
    "5",
    "ü",
    "mod+z",
    "mod+shift+z",
    "mod+shift+alt+z",
    "shift+ ",
    "ctrl+ ",
    "alt+ArrowLeft",
    "mod+/",
    "mod+shift+ArrowUp",
    // mod+ctrl is redundant (the matcher's ctrl path ignores mod) but not malformed
    "mod+ctrl+a",
    // stable named keys outside the autocomplete vocabulary still match at runtime
    "mod+Insert",
    "PrintScreen",
    "MediaPlayPause",
  ])("accepts %s", (binding) => {
    expect(validateKeyBinding(binding)).toEqual([]);
  });

  it.each([
    ["mod+Dead", "is not a known key name"],
    ["mod+Unidentified", "is not a known key name"],
  ])("flags the transient IME state %s", (binding, issue) => {
    expect(validateKeyBinding(binding).join("; ")).toContain(issue);
  });

  it.each([
    ["", "has no key after the last \"+\""],
    ["mod+", "has no key after the last \"+\""],
    ["mod++", "has no key after the last \"+\""],
    ["mod++", "the plus key cannot be bound"],
    ["+a", "has an empty modifier part"],
    ["bogus+Enter", "has unknown modifier \"bogus\""],
    ["shift+shift+a", "repeats modifier \"shift\""],
    ["mod+mod+a", "repeats modifier \"mod\""],
    ["mod+ArrowUpp", "is not a known key name"],
    ["mod+space", "is not a known key name"],
    // a single code point that is not a letter/number/symbol/punct (U+00A0 is a separator)
    ["\u00a0", "is not a printable character"],
  ])("flags %s with %s", (binding, issue) => {
    const issues = validateKeyBinding(binding);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join("; ")).toContain(issue);
  });
});

describe("withoutDeadBindings", () => {
  it("drops the app bindings the matcher can never hit and keeps the default ones", () => {
    const keymap: Keymap = { ...DEFAULT_KEYMAP, moveDown: ["j", "hyper+j", "mod+"], moveLeft: undefined };
    const live = withoutDeadBindings(keymap);
    expect(live.moveDown).toEqual(["j"]);
    expect(live.moveUp).toEqual(["ArrowUp"]);
    expect("moveLeft" in live).toBe(false);
  });
});

describe("validateKeymap", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("warns in development and only once per unique action:binding", () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn");
    const keymap: Keymap = { undo: ["badmod+z"], redo: ["mod+Nope"] };
    validateKeymap(keymap);
    validateKeymap(keymap);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('binding "badmod+z" for action "undo"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('binding "mod+Nope" for action "redo"'));
  });

  it("stays silent in production and does not consume the warn-once slot", () => {
    vi.stubEnv("NODE_ENV", "production");
    validateKeymap({ undo: ["consumedslot+z"] });
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn");
    validateKeymap({ undo: ["consumedslot+z"] });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("stays silent for a fully valid keymap", () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn");
    validateKeymap({ undo: ["mod+z"], moveUp: ["ArrowUp"] });
    expect(warn).not.toHaveBeenCalled();
  });

  it("skips keymap entries with no bindings", () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn");
    validateKeymap({ undo: ["mod+z"], moveUp: undefined });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("key-syntax warnings stay bounded", () => {
  afterEach(() => {
    resetWarnDevOnce();
    vi.restoreAllMocks();
  });

  it("stops warning about invalid bindings after the shared cap", () => {
    resetWarnDevOnce();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    validateKeymap({ undo: Array.from({ length: MAX_WARNED_TEXTS + 50 }, (_, i) => `bad${i}+z`) });
    expect(warn).toHaveBeenCalledTimes(MAX_WARNED_TEXTS);
  });

  it("stops warning about shared bindings after the shared cap", () => {
    resetWarnDevOnce();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mods = ["mod", "mod+shift", "alt", "alt+shift", "mod+alt", "mod+alt+shift"];
    const bindings = mods.flatMap((mod) => Array.from("abcdefghijklmnopqrstuvwxyz", (letter) => `${mod}+${letter}`));
    validateSharedBindings({ undo: bindings, saveAll: bindings }, false);
    expect(warn).toHaveBeenCalledTimes(MAX_WARNED_TEXTS);
  });
});
