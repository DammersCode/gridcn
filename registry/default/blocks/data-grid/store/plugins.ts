import type { Keymap } from "../types";
import type { DataGridPlugin, GridCommand } from "../types";
import type { PluginCellMenuCtx, PluginMenuItem } from "../plugin-menu-types";
import { DEFAULT_KEYMAP } from "../keyboard";
import { bindingSignature } from "../keyboard/match-keymap";
import { reportCallbackErrorOnce } from "./write-ack";
import type {
  ResolvedBandSegment,
  ResolvedPluginMount,
  ResolvedPluginOverlay,
  ResolvedPlugins,
  PluginDataChangeObserver,
} from "./types";
import { at } from "../lib/typed";
import { isBuiltInAction } from "../keyboard/default-keymap";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The shared empty identity: a grid with no plugins never allocates a fresh resolved object per config sync. */
export const EMPTY_PLUGINS: ResolvedPlugins = {
  list: [],
  overlays: [],
  bands: { top: [], bottom: [] },
  mounts: [],
  observers: [],
  columnObservers: [],
  cellMenuItems: [],
};

/** A dev warning that fires at most once per key per store (resolution re-runs on list changes; a static conflict must not re-warn per change). */
export type PluginWarnOnce = (key: string, message: string) => void;

/**
 * Whether two `plugins` props resolve to the same plugins: same length, the same `name` per entry,
 * and every member (`Overlay`, `rowBands`, `onDataChange`, `commands`, `keymap`, `Mount`) kept its
 * identity. An equal list reuses `state.plugins` (and the merged `commands`/`keymap`), so an
 * inline `plugins={[fill.plugin, …]}` array with stable members changes nothing.
 */
export function pluginsListEqual(a: readonly DataGridPlugin[] | undefined, b: readonly DataGridPlugin[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pa = at(a, i);
    const pb = at(b, i);
    if (pa.name !== pb.name || pa.Overlay !== pb.Overlay || pa.rowBands !== pb.rowBands || pa.onDataChange !== pb.onDataChange || pa.onColumnAction !== pb.onColumnAction) {
      return false;
    }
    if (pa.commands !== pb.commands || pa.keymap !== pb.keymap || pa.Mount !== pb.Mount || pa.cellMenuItems !== pb.cellMenuItems) return false;
  }
  return true;
}

/** plugin object -> the store whose mounted grid holds it; a plugin instance attaches to ONE grid. */
const pluginAttachments = new WeakMap<object, object>();

function ownedByAnotherStore(plugin: DataGridPlugin, store: object): boolean {
  const owner = pluginAttachments.get(plugin);
  return owner !== undefined && owner !== store;
}

/**
 * Claims each plugin for `store` (call from a mount effect) and drops the ones another live grid
 * already holds, dev-warning once per dropped plugin. `release` frees the claims this call made.
 */
export function claimPluginAttachments(
  list: readonly DataGridPlugin[],
  store: object,
  warn: PluginWarnOnce,
): { kept: readonly DataGridPlugin[]; release: () => void } {
  const kept: DataGridPlugin[] = [];
  for (const plugin of list) {
    if (ownedByAnotherStore(plugin, store)) {
      if (process.env.NODE_ENV !== "production") warn(
        `attach:${plugin.name}`,
        `plugin "${plugin.name}" is already attached to another grid; a plugin instance attaches to one grid — pass a fresh plugin object (the add-on hook's result) to each grid`,
      );
      continue;
    }
    pluginAttachments.set(plugin, store);
    kept.push(plugin);
  }
  return {
    kept: kept.length === list.length ? list : kept,
    release: () => {
      for (const plugin of kept) if (pluginAttachments.get(plugin) === store) pluginAttachments.delete(plugin);
    },
  };
}

/**
 * Dev-warns once per plugin whose `Overlay` or `Mount` identity changed between `oldList` and
 * `newList` (same `name`): the new component identity remounts the component and loses its state.
 */
export function warnPluginComponentRemounts(
  oldList: readonly DataGridPlugin[],
  newList: readonly DataGridPlugin[],
  warn: PluginWarnOnce,
): void {
  for (const next of newList) {
    const prev = oldList.find((p) => p.name === next.name);
    if (!prev) continue;
    if (prev.Overlay !== undefined && prev.Overlay !== next.Overlay) {
      if (process.env.NODE_ENV !== "production") warn(`remount-overlay:${next.name}`, `plugin "${next.name}"'s Overlay component identity changed; the overlay remounts and loses its state`);
    }
    if (prev.Mount !== undefined && prev.Mount !== next.Mount) {
      if (process.env.NODE_ENV !== "production") warn(`remount-mount:${next.name}`, `plugin "${next.name}"'s Mount component identity changed; the mount remounts and loses its state`);
    }
  }
}

/**
 * Builds the resolved plugin members from the claimed list (duplicate `name`s dev-warn and the
 * later plugin is ignored: `list` drops it, so the command and keymap merges skip it too; members
 * keep array order). Runs only when the list actually changes, so the conflict warnings below do
 * not re-fire on every render of an unchanged inline array.
 */
export function resolvePlugins(list: readonly DataGridPlugin[], warn: PluginWarnOnce): ResolvedPlugins {
  if (list.length === 0) return EMPTY_PLUGINS;
  const seen = new Set<string>();
  const unique: DataGridPlugin[] = [];
  for (const plugin of list) {
    if (seen.has(plugin.name)) {
      if (process.env.NODE_ENV !== "production") warn(
        `name:${plugin.name}`,
        `two plugins named "${plugin.name}"; the later one is ignored — the name is the plugin's React key and its identity`,
      );
      continue;
    }
    seen.add(plugin.name);
    unique.push(plugin);
  }
  const overlays: ResolvedPluginOverlay[] = [];
  const mounts: ResolvedPluginMount[] = [];
  const observers: PluginDataChangeObserver[] = [];
  const columnObservers: NonNullable<DataGridPlugin["onColumnAction"]>[] = [];
  const cellMenuItems: ResolvedPlugins["cellMenuItems"][number][] = [];
  const bands = { top: [] as ResolvedBandSegment[], bottom: [] as ResolvedBandSegment[] }; // empty-array literals need their element type
  for (const plugin of unique) {
    if (plugin.Overlay) overlays.push({ name: plugin.name, Overlay: plugin.Overlay });
    if (plugin.Mount) mounts.push({ name: plugin.name, Mount: plugin.Mount });
    if (plugin.onDataChange) observers.push(plugin.onDataChange);
    if (plugin.onColumnAction) columnObservers.push(plugin.onColumnAction);
    const items = plugin.cellMenuItems;
    if (items) cellMenuItems.push((ctx) => items(ctx));
    if (plugin.rowBands) {
      const { top, bottom, render } = plugin.rowBands;
      if (top && top.length > 0) bands.top.push({ name: plugin.name, rows: top, render });
      if (bottom && bottom.length > 0) bands.bottom.push({ name: plugin.name, rows: bottom, render });
    }
  }
  return { list: unique.length === list.length ? list : unique, overlays, bands, mounts, observers, columnObservers, cellMenuItems };
}

/** The plugins' cell menu items in plugin order; a throwing plugin adds none, and its first throw goes to `reportError` after the render. */
export function pluginCellMenuItems(plugins: ResolvedPlugins, ctx: PluginCellMenuCtx): PluginMenuItem[] {
  return plugins.cellMenuItems.flatMap((items) => {
    try {
      return [...items(ctx)];
    } catch (error) {
      reportCallbackErrorOnce(items, "cellMenuItems", "plugin cellMenuItems threw:", error);
      return [];
    }
  });
}

/**
 * The merged command map: the plugins' commands in array order (the first plugin keeps a name
 * and a later one is dropped, dev-warned; a built-in action name is dropped, dev-warned), then the
 * consumer's `commands` over everything (the app owner's explicit choice, silently). `null` when
 * nothing lands.
 */
export function mergePluginCommands(
  plugins: readonly DataGridPlugin[],
  consumerCommands: Record<string, GridCommand<unknown>> | null | undefined,
  warn: PluginWarnOnce,
): Record<string, GridCommand<unknown>> | null {
  const merged: Record<string, GridCommand<unknown>> = {};
  const sourceOf: Record<string, string> = {};
  for (const plugin of plugins) {
    if (!plugin.commands) continue;
    for (const [name, command] of Object.entries(plugin.commands)) {
      if (isBuiltInAction(name)) {
        if (process.env.NODE_ENV !== "production") warn(
          `cmd-builtin:${plugin.name}:${name}`,
          `plugin "${plugin.name}"'s command "${name}" names a built-in action and is dropped — plugins cannot replace core behavior`,
        );
        continue;
      }
      const prior = sourceOf[name];
      if (prior !== undefined) {
        if (process.env.NODE_ENV !== "production") warn(`cmd-conflict:${name}:${prior}:${plugin.name}`, `plugins "${prior}" and "${plugin.name}" both define command "${name}"; the first plugin keeps it and the later command is dropped`);
        continue;
      }
      merged[name] = command;
      sourceOf[name] = plugin.name;
    }
  }
  if (consumerCommands) Object.assign(merged, consumerCommands);
  return Object.keys(merged).length > 0 ? merged : null;
}

/** The find-replace add-on's plugin name: its `openFind` takes the `focusSearch` key by design. */
const FIND_REPLACE_PLUGIN = "find-replace";

function dedupeBySignature(bindings: readonly string[]): string[] {
  const seen = new Set<string>();
  return bindings.filter((binding) => {
    const signature = bindingSignature(binding);
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}

/**
 * The merged keymap: `DEFAULT_KEYMAP` <- the plugins' keymaps (array order) <- the `keys` of the
 * consumer's `commands` <- the consumer's `keymap` (always last, and wins). A plugin command's `keys`
 * act as a keymap entry of the plugin unless its `keymap` names the command. A plugin entry names a command the plugin defines; any other
 * entry is dropped, dev-warned. An entry is the action's full binding list: keys that differ only in
 * letter case count once, and an empty list unbinds the action. A binding another action already
 * holds (default keymap, consumer keymap, or an earlier plugin) is dropped, dev-warned. A plugin
 * binding takes a chord from the default `focusSearch` binding; it dev-warns unless the plugin is
 * find-replace or the consumer's `keymap` sets `focusSearch`.
 */
export function mergePluginKeymaps(
  plugins: readonly DataGridPlugin[],
  consumerKeymap: Keymap | undefined,
  warn: PluginWarnOnce,
  consumerCommands?: Record<string, GridCommand<unknown>> | null,
): Keymap {
  const merged: Keymap = { ...DEFAULT_KEYMAP };
  for (const plugin of plugins) {
    const entries = { ...commandKeys(plugin.commands), ...plugin.keymap };
    for (const [name, bindings] of Object.entries(entries)) {
      if (isBuiltInAction(name)) {
        if (process.env.NODE_ENV !== "production") warn(
          `keymap-unpluggable:${plugin.name}:${name}`,
          `plugin "${plugin.name}"'s keymap binds "${name}", which is a built-in action; the entry is dropped — a plugin keymap binds the plugin's own commands`,
        );
        continue;
      }
      if (!plugin.commands || !(name in plugin.commands)) {
        if (process.env.NODE_ENV !== "production") warn(
          `keymap-unknown:${plugin.name}:${name}`,
          `plugin "${plugin.name}"'s keymap binds "${name}" but the plugin defines no such command; the entry is dropped — a plugin keymap binds the plugin's own commands only`,
        );
        continue;
      }
      const given = dedupeBySignature(bindings ?? []);
      const takesSearchKey = !consumerKeymap?.focusSearch;
      const effective: Keymap = consumerKeymap ? { ...merged, ...consumerKeymap } : merged;
      const taken = new Set<string>();
      for (const [other, otherBindings] of Object.entries(effective)) {
        if (other === name || (other === "focusSearch" && takesSearchKey)) continue;
        for (const binding of otherBindings ?? []) taken.add(bindingSignature(binding));
      }
      const kept = given.filter((binding) => !taken.has(bindingSignature(binding)));
      if (kept.length < given.length) {
        if (process.env.NODE_ENV !== "production") warn(
          `keymap-collide:${plugin.name}:${name}`,
          `plugin "${plugin.name}"'s binding for "${name}" repeats a key that another action, the default keymap, or the consumer's keymap already binds; the colliding binding is dropped`,
        );
      }
      if (kept.length > 0 || given.length === 0) merged[name] = kept;
      if (takesSearchKey && merged.focusSearch) {
        const keptSignatures = new Set(kept.map((binding) => bindingSignature(binding)));
        const searchKeys = merged.focusSearch.filter((binding) => !keptSignatures.has(bindingSignature(binding)));
        if (process.env.NODE_ENV !== "production" && searchKeys.length < merged.focusSearch.length && plugin.name !== FIND_REPLACE_PLUGIN) {
          warn(
            `keymap-search:${plugin.name}:${name}`,
            `plugin "${plugin.name}"'s binding for "${name}" takes the focusSearch key, so the key no longer focuses the toolbar search; set keymap.focusSearch to keep a search key or to [] to hand the key over`,
          );
        }
        merged.focusSearch = searchKeys;
      }
    }
  }
  Object.assign(merged, commandKeys(consumerCommands), consumerKeymap);
  return merged;
}

function commandKeys(commands: Record<string, GridCommand<unknown>> | null | undefined): Keymap {
  const keymap: Keymap = {};
  for (const [name, command] of Object.entries(commands ?? {})) if (command.keys) keymap[name] = dedupeBySignature(command.keys);
  return keymap;
}

/** Resolves one grid's plugin list, skipping plugins another live grid holds; an absent list is the shared empty identity. */
export function resolvePluginsList(list: readonly DataGridPlugin[] | undefined, store: object, warn: PluginWarnOnce): ResolvedPlugins {
  if (!list || list.length === 0) return EMPTY_PLUGINS;
  const free = list.filter((plugin) => !ownedByAnotherStore(plugin, store));
  return resolvePlugins(free.length === list.length ? list : free, warn);
}
