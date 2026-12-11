import { fieldOf, isRecord } from "../lib/typed";
import { createWarnOnce } from "../is-dev";

declare const process: { env: { NODE_ENV?: string | undefined } };

type AnyFn = (...args: never[]) => unknown;
const isFn = <F extends AnyFn>(value: unknown): value is F => typeof value === "function";
/** A save handler of any change and context type, as the server hooks hold it. */
export type SaveFn = (change: never, ctx: never) => unknown;

/** What a server hook registers for the `data` array it hands out: its own provider props, and a wrapper that tracks a provider `onSave`. */
export type ServerWiring = {
  props: Readonly<Record<string, unknown>>;
  wrapSave: (save: SaveFn) => SaveFn;
};

/** Each observer joins the hook's while the grid reads the matching state from the hook; `null` means always. */
const OBSERVERS = [
  ["onDataChange", null],
  ["onRenderedRowsChange", null],
  ["onSortStateChange", "sortState"],
  ["onFilterStateChange", "filterState"],
  ["onFilterJoinChange", "filterJoin"],
  ["onSearchTextChange", "searchText"],
  ["onGroupByChange", "groupBy"],
  ["onPivotChange", "pivot"],
  ["onExpandedChange", "expanded"],
] as const;

const wirings = new WeakMap<object, ServerWiring>();
const bothCache = new WeakMap<AnyFn, WeakMap<AnyFn, AnyFn>>();
const pluginCache = new WeakMap<
  readonly unknown[],
  WeakMap<readonly unknown[], readonly unknown[]>
>();
const savesCache = new WeakMap<ServerWiring, WeakMap<SaveFn, SaveFn>>();
const hookHandlers = new WeakSet<object>();
const warnOnce = createWarnOnce();

/** Lets `applyServerWiring` find the hook that produced `data`, so a provider prop after the hook's spread joins the hook's handler instead of replacing it. */
export function registerServerWiring(data: object, wiring: ServerWiring) {
  wirings.set(data, wiring);
  if (process.env.NODE_ENV !== "production") {
    const handler = wiring.props["onDataChange"];
    if (typeof handler === "function") hookHandlers.add(handler);
  }
}

function cached<K extends object, V extends object>(
  outer: WeakMap<K, WeakMap<K, V>>,
  first: K,
  second: K,
  make: () => V,
): V {
  let inner = outer.get(first);
  if (!inner) outer.set(first, (inner = new WeakMap()));
  let value = inner.get(second);
  if (!value) inner.set(second, (value = make()));
  return value;
}

const runBoth = (own: AnyFn, theirs: AnyFn): AnyFn =>
  cached(bothCache, own, theirs, () => (...args: never[]) => {
    try {
      own(...args);
    } finally {
      theirs(...args);
    }
  });

/** The hook's plugins first, then the provider's that the hook does not hold. */
const mergePlugins = (own: readonly unknown[], theirs: readonly unknown[]) =>
  cached(pluginCache, own, theirs, () => [
    ...own,
    ...theirs.filter((plugin) => !own.includes(plugin)),
  ]);

/**
 * Joins the props of a grid whose `data` came from a server hook with the hook's own handlers and plugins.
 * Observers run the hook's handler, then the provider's. `plugins` keeps the hook's first. A provider `onSave` runs in place of
 * the hook's `onSave` option and stays tracked for `refreshAfterSave`.
 */
export function applyServerWiring<T extends object>(props: T): T {
  const data = fieldOf(props, "data");
  const wiring =
    typeof data === "object" && data !== null ? wirings.get(data) : undefined;
  if (!wiring) {
    const handler = fieldOf(props, "onDataChange");
    if (process.env.NODE_ENV !== "production" && typeof handler === "function" && hookHandlers.has(handler))
      warnOnce(
        "unwired-data",
        "`data` is not the array that the spread hook returned, so props after the spread replace the hook's handlers and plugins instead of joining them. Pass the hook's `data` unchanged.",
      );
    return props;
  }
  const given: Record<string, unknown> = isRecord(props) ? props : {};
  const own = wiring.props;
  // the hook's `data` without any other value of its spread, such as a read-only preview, joins nothing
  const spread = Object.keys(own).some((key) => key !== "data" && own[key] !== undefined && given[key] === own[key]);
  if (!spread) return props;
  let next: Record<string, unknown> | null = null;
  const set = (key: string, value: unknown) => {
    if (given[key] === value) return;
    next ??= { ...given };
    next[key] = value;
  };
  for (const [key, state] of OBSERVERS) {
    if (state && given[state] !== own[state]) continue;
    const hook = isFn(own[key]) ? own[key] : undefined;
    const provider = isFn(given[key]) ? given[key] : undefined;
    if (hook)
      set(key, provider && provider !== hook ? runBoth(hook, provider) : hook);
  }
  const hookPlugins = Array.isArray(own["plugins"]) ? own["plugins"] : undefined;
  const providerPlugins = Array.isArray(given["plugins"]) ? given["plugins"] : undefined;
  if (hookPlugins)
    set(
      "plugins",
      providerPlugins && providerPlugins !== hookPlugins
        ? mergePlugins(hookPlugins, providerPlugins)
        : hookPlugins,
    );
  const hookSave = isFn<SaveFn>(own["onSave"]) ? own["onSave"] : undefined;
  const providerSave = isFn<SaveFn>(given["onSave"]) ? given["onSave"] : undefined;
  if (providerSave && providerSave !== hookSave) {
    let wrapped = savesCache.get(wiring);
    if (!wrapped) savesCache.set(wiring, (wrapped = new WeakMap()));
    let tracked = wrapped.get(providerSave);
    if (!tracked)
      wrapped.set(providerSave, (tracked = wiring.wrapSave(providerSave)));
    set("onSave", tracked);
  } else if (hookSave) set("onSave", hookSave);
  return next ?? props;
}
