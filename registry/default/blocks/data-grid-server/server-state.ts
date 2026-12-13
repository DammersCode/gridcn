"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_LABELS, serverSpecKey, type DataGridPlugin, type DataGridStoreWrapper, type FilterNode, type GridErrorEvent, type ServerSpec, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { callIsolated, emitAddonError, EMPTY_SERVER_SPEC, registerServerWiring, type PivotSpec } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { searchWords } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { DEFAULT_RESHAPE_DELAY, MIN_RESHAPE_DELAY, MIN_REVALIDATE_INTERVAL, readReshapeDelay, readRevalidateInterval } from "./fetch-hygiene";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The request state every mode of `useDataGridServerRows` returns. */
export type DataSourceState = {
  /** `"error"` wins over `"loading"`. */
  status: "loading" | "error" | "ready";
  /** A request of the current spec is in flight. */
  loading: boolean;
  /** The latest failure of the current spec, or `null`. */
  error: unknown;
  /** Repeats the failed requests. Does nothing without an error. */
  retry: () => void;
  /** Fetches what is in view again and keeps it on screen until the answer lands. The hook calls it after saves settle by `refreshAfterSave`. */
  refresh: () => void;
  /** Asks the server to place the rows again after a push: one `refresh()` on the next frame, or after `reshapeDelayMs`. Calls in one frame join. */
  reshape: () => void;
};

/** Runs `callback` on the next animation frame, or after 16 ms where there is none. Returns the cancel. */
export function scheduleFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 16);
  return () => clearTimeout(id);
}


/** Controlled or uncontrolled state with a stable setter that always calls the latest `onChange`, isolated under `label`. */
export function useControlled<T>(controlled: T | undefined, initial: () => T, onChange: ((next: T) => void) | undefined, label: string) {
  const [inner, setInner] = useState(initial);
  const latest = useRef({ controlled, onChange });
  useLayoutEffect(() => {
    latest.current = { controlled, onChange };
  });
  const set = useCallback((next: T) => {
    if (latest.current.controlled === undefined) setInner(next);
    isolate(label, () => latest.current.onChange?.(next));
  }, [label]);
  return [controlled ?? inner, set, setInner] as const;
}

/** The result of the engine on screen while the other engine of a hand-off still loads. */
type EngineResult = { loading: boolean; error: unknown; status: string; rootProps: object; providerProps: object; gridProps: object; retry: () => void; refresh: () => void; reshape: () => void };

/**
 * The rows of the engine on screen, read-only, with the state and the controls of the engine the spec asks for: a refresh or a
 * retry reaches the engine that answers, and its failure shows next to the rows on screen.
 */
export function handOffResult<TResult extends EngineResult>(shown: TResult, requested: TResult): TResult {
  const failed = requested.error !== null;
  const root = { loading: !failed, error: requested.error, onRetry: requested.retry };
  return {
    ...shown,
    loading: !failed,
    error: requested.error,
    status: failed ? "error" : "loading",
    retry: requested.retry,
    refresh: requested.refresh,
    reshape: requested.reshape,
    rootProps: { ...shown.rootProps, ...root },
    providerProps: { ...shown.providerProps, serverHeld: true },
    gridProps: { ...shown.gridProps, ...root, serverHeld: true },
  };
}

/** Runs a consumer callback so that a throw cannot break the caller's bookkeeping. */
export function isolate(label: string, call: () => unknown) {
  callIsolated(`useDataGridServerRows ${label} threw:`, call, "[data-grid-server]");
}

/** The grid stores that the refresh guards of one hook are mounted in; both engines of a hook render into the same grid. */
export type GridStores = Set<DataGridStoreWrapper>;

/** Sends a failed request as `load-failed` to the hook's `onError`, else to the grid's `onError`. */
export function reportLoadFailure(stores: GridStores, onError: ((event: GridErrorEvent) => void) | undefined, error: unknown, retry: () => void): void {
  const store = stores.values().next().value;
  const event: GridErrorEvent = { code: "load-failed", message: (store?.getState().labels ?? DEFAULT_LABELS).grid.errorState, error, retry };
  if (onError || store) emitAddonError(onError, store, event);
}

/** The refresh guard first, then the consumer's plugins; the array keeps its identity while `own` does. */
export function useMountedPlugins(guard: readonly DataGridPlugin<unknown>[], own?: readonly DataGridPlugin<unknown>[]) {
  return useMemo(() => (own && own.length > 0 ? [...guard, ...own] : guard), [guard, own]);
}

export type ServerSpecOptions = {
  spec?: ServerSpec | undefined;
  defaultSpec?: Partial<ServerSpec> | (() => Partial<ServerSpec> | undefined) | undefined;
  onSpecChange?: ((spec: ServerSpec) => void) | undefined;
} & ServerPivotOptions;

/** The pivot of a grouped server source, with the shape and the controlled-pair rules of the grid's `pivot` props. */
export type ServerPivotOptions = {
  /** Controls the pivot; it wins over `spec.pivot`. `{ columnIds: [] }` is off. Pair it with `onPivotChange`. */
  pivot?: PivotSpec | undefined;
  /** Seeds the pivot once when `defaultSpec` holds no `pivot`. A function runs once on the client after mount. Ignored under a controlled `spec` or `pivot`. */
  defaultPivot?: PivotSpec | (() => PivotSpec | null | undefined) | undefined;
  /** Fires after the grid changes the pivot, with `{ columnIds: [] }` when it turns off. */
  onPivotChange?: ((next: PivotSpec) => void) | undefined;
};

const PIVOT_OFF: PivotSpec = { columnIds: [] };

/** The sort, filter, and search of a server source, with stable change handlers for the grid's controlled state. */
export function useServerSpec(source: ServerSpecOptions, afterChange: () => void, groups = false) {
  const lateSeed = typeof source.defaultSpec === "function" && source.spec === undefined ? source.defaultSpec : null;
  const latePivot = typeof source.defaultPivot === "function" && source.spec === undefined && source.pivot === undefined ? source.defaultPivot : null;
  const pivotSeed = typeof source.defaultPivot === "function" ? undefined : source.defaultPivot;
  const [spec, setSpec, seedSpec] = useControlled<ServerSpec>(source.spec, () => specOf({ pivot: pivotSeed, ...(typeof source.defaultSpec === "function" ? undefined : source.defaultSpec) }, groups), source.onSpecChange, "onSpecChange");
  const [ready, setReady] = useState(lateSeed === null && latePivot === null);
  const lateSeedRef = useRef({ seed: lateSeed, latePivot, pivotSeed, spec });
  // A function seed runs after mount, on the client only, so the server render and the first client render match.
  useLayoutEffect(() => {
    const { seed, latePivot: pivotOf, spec: first } = lateSeedRef.current;
    // the seeds run once, and a StrictMode remount repeats this effect
    lateSeedRef.current = { ...lateSeedRef.current, seed: null, latePivot: null };
    let { pivotSeed: pivot } = lateSeedRef.current;
    let value: Partial<ServerSpec> | undefined;
    if (seed) isolate("defaultSpec", () => (value = seed()));
    if (pivotOf) isolate("defaultPivot", () => (pivot = pivotOf() ?? undefined));
    if (value || pivotOf) seedSpec(specOf({ pivot, ...(value ?? first) }, groups));
    setReady(true);
  }, [seedSpec, groups]);
  const live = useRef({ spec, afterChange, source });
  const byWordRef = useRef(true);
  useLayoutEffect(() => {
    live.current = { spec, afterChange, source };
  });
  const changeSpec = useCallback(
    (next: Partial<ServerSpec>) => {
      const before = serverSpecKey(live.current.spec);
      const merged = { ...live.current.spec, ...next };
      if (merged.groupBy?.length === 0) delete merged.groupBy;
      if (merged.filterJoin !== "or") delete merged.filterJoin;
      delete merged.searchByWord;
      if (!byWordRef.current && splitsPhrase(merged.searchText)) merged.searchByWord = false;
      if (!merged.pivot?.columnIds.length) delete merged.pivot;
      // Two changes in one effect (a URL restore) merge instead of overwriting each other.
      live.current.spec = merged;
      setSpec(merged);
      // A filter row that waits for its value changes no row, so the page stays.
      if (serverSpecKey(merged) !== before) live.current.afterChange();
    },
    [setSpec],
  );
  const onSortStateChange = useCallback((sorts: SortSpec[]) => changeSpec({ sorts }), [changeSpec]);
  const onFilterStateChange = useCallback((filters: FilterNode[]) => changeSpec({ filters }), [changeSpec]);
  // A seeded or controlled spec lacks the marks the grid sets from the columns; the request reads them without a spec change.
  const [gridFilters, onGridFilters] = useState<readonly FilterNode[] | null>(null);
  const onFilterJoinChange = useCallback((join: "and" | "or") => changeSpec({ filterJoin: join === "or" ? "or" : undefined }), [changeSpec]);
  const onSearchTextChange = useCallback((searchText: string) => changeSpec({ searchText }), [changeSpec]);
  // The flag reaches the spec only when it changes the answer, so opening Find on one word refetches nothing.
  const onSearchByWordChange = useCallback(
    (byWord: boolean) => {
      if (byWordRef.current === byWord) return;
      byWordRef.current = byWord;
      if (splitsPhrase(live.current.spec.searchText)) changeSpec({});
    },
    [changeSpec],
  );
  const onGroupByChange = useCallback((groupBy: readonly string[]) => changeSpec({ groupBy }), [changeSpec]);
  const onPivotChange = useCallback(
    (next: PivotSpec) => {
      const { pivot: controlled, onPivotChange: notify } = live.current.source;
      if (controlled === undefined) changeSpec({ pivot: { columnIds: [...next.columnIds] } });
      else live.current.afterChange();
      if (notify) isolate("onPivotChange", () => notify(next));
    },
    [changeSpec],
  );
  const controlledKey = source.pivot === undefined ? undefined : JSON.stringify(source.pivot.columnIds);
  // Keyed by the ids, so an equal controlled pivot keeps its identity and the grid skips the sync.
  const controlled = useMemo(() => {
    if (controlledKey === undefined) return undefined;
    const parsed: unknown = JSON.parse(controlledKey);
    const columnIds = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    return columnIds.length ? { columnIds } : null;
  }, [controlledKey]);
  // An ungrouped request with `pivot` is refused, so `pivot` waits in the raw spec until `groupBy` returns.
  const shown = useMemo(() => {
    const unpivoted = controlled === undefined ? spec : controlled === null ? withoutPivot(spec) : { ...spec, pivot: controlled };
    const own = gridFilters && gridFilters !== unpivoted.filters && rowsKey(gridFilters) === rowsKey(unpivoted.filters) ? withMarks(unpivoted, gridFilters) : unpivoted;
    if (own.pivot && !own.groupBy?.length) return withoutPivot(own);
    // The grid reads the first pivot column id only, so the request carries that one.
    return own.pivot && own.pivot.columnIds.length > 1 ? { ...own, pivot: { columnIds: own.pivot.columnIds.slice(0, 1) } } : own;
  }, [spec, controlled, gridFilters]);
  const pivot = shown.pivot ?? PIVOT_OFF;
  const [gridStores] = useState<GridStores>(() => new Set());
  return { spec: shown, ready, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, onSearchByWordChange, onGroupByChange, pivot, onPivotChange, gridStores, onGridFilters };
}

/** The result of {@link useServerSpec}, shared by the group and flat engines, plus the refresh of the other engine while this one does not answer the spec. */
export type ServerSpecState = ReturnType<typeof useServerSpec> & { refreshElsewhere?: (() => void) | undefined };

/** `spec` with the grid's filters when their marks change the request; otherwise `spec` itself. */
function withMarks(spec: ServerSpec, filters: readonly FilterNode[]): ServerSpec {
  const marked = { ...spec, filters };
  return serverSpecKey(marked) === serverSpecKey(spec) ? spec : marked;
}

/** The filter rows without the ids and the `requiresValue` mark that the grid sets. */
const rowsKey = (filters: readonly FilterNode[]): string => JSON.stringify(filters, (key, value: unknown) => (key === "filterId" || key === "requiresValue" ? undefined : value));

const specOf = (seed?: Partial<ServerSpec>, groups = false): ServerSpec => ({
  sorts: [...(seed?.sorts ?? EMPTY_SERVER_SPEC.sorts)],
  filters: [...(seed?.filters ?? EMPTY_SERVER_SPEC.filters)],
  ...(seed?.filterJoin === "or" ? { filterJoin: "or" as const } : null),
  searchText: seed?.searchText ?? EMPTY_SERVER_SPEC.searchText,
  ...(groups && seed?.groupBy?.length ? { groupBy: [...seed.groupBy] } : null),
  ...(groups && seed?.aggregates?.length ? { aggregates: [...seed.aggregates] } : null),
  ...(groups && seed?.pivot?.columnIds.length ? { pivot: { columnIds: [...seed.pivot.columnIds] } } : null),
});

/** Whether a search of `text` by word differs from a search of it as one phrase. */
function splitsPhrase(text: string): boolean {
  const words = searchWords(text);
  return text.trim() !== "" && !(words.length === 1 && words[0] === text.trim());
}

/** `spec` without `pivot`. */
export function withoutPivot(spec: ServerSpec): ServerSpec {
  const { pivot: _pivot, ...rest } = spec;
  return rest;
}

type RevalidationInput = {
  /** The `revalidateIntervalMs` option as the consumer passed it. */
  interval: unknown;
  /** Runs the refresh when a tick is due. */
  onTick: () => void;
  /** A request is in flight: a due tick waits until this turns false and then runs once. */
  busy: boolean;
  /** `false` skips the tick and waits for the next one. */
  canTick?: (() => boolean) | undefined;
  /** A change restarts the clock. */
  resetKey: string;
};

/**
 * Runs `onTick` every `interval` ms while the page is visible. The clock chains `setTimeout`, so ticks never stack, and
 * `restart` (called by every refresh) pushes the next tick a full interval away. Returns `restart`.
 */
export function useRevalidation({ interval: raw, onTick, busy, canTick, resetKey }: RevalidationInput) {
  const { interval, invalid, raised } = readRevalidateInterval(raw);
  const live = useRef({ interval, onTick, busy, canTick });
  useLayoutEffect(() => {
    live.current = { interval, onTick, busy, canTick };
  });
  const clock = useRef<{ timer: ReturnType<typeof setTimeout> | null; deadline: number; waiting: boolean; warned: boolean; warnedRaised: boolean }>({ timer: null, deadline: 0, waiting: false, warned: false, warnedRaised: false });

  const fireRef = useRef<() => void>(() => {});
  const arm = useCallback(() => {
    const state = clock.current;
    if (state.timer !== null) clearTimeout(state.timer);
    state.timer = null;
    const { interval: ms } = live.current;
    if (ms === null || typeof document === "undefined" || document.visibilityState === "hidden") return;
    state.timer = setTimeout(() => {
      state.timer = null;
      fireRef.current();
    }, Math.max(0, state.deadline - Date.now()));
  }, []);

  const restart = useCallback(() => {
    clock.current.deadline = Date.now() + (live.current.interval ?? 0);
    clock.current.waiting = false;
    arm();
  }, [arm]);

  const fire = useCallback(() => {
    if (live.current.busy) {
      clock.current.waiting = true;
      return;
    }
    if (!live.current.canTick || live.current.canTick()) live.current.onTick();
    restart();
  }, [restart]);
  useLayoutEffect(() => {
    fireRef.current = fire;
  }, [fire]);

  useEffect(() => {
    if (invalid && process.env.NODE_ENV !== "production" && !clock.current.warned) {
      clock.current.warned = true;
      console.warn("[data-grid-server] revalidateIntervalMs must be a number of milliseconds above 0, so revalidation is off");
    }
  }, [invalid]);

  useEffect(() => {
    if (raised && process.env.NODE_ENV !== "production" && !clock.current.warnedRaised) {
      clock.current.warnedRaised = true;
      console.warn(`[data-grid-server] revalidateIntervalMs below ${MIN_REVALIDATE_INTERVAL} ms is raised to ${MIN_REVALIDATE_INTERVAL} ms`);
    }
  }, [raised]);

  useEffect(() => {
    if (interval === null || typeof document === "undefined") return;
    restart();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (clock.current.timer !== null) clearTimeout(clock.current.timer);
        clock.current.timer = null;
      } else if (Date.now() >= clock.current.deadline) fire();
      else arm();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const ticking = clock.current;
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (ticking.timer !== null) clearTimeout(ticking.timer);
      ticking.timer = null;
    };
    // `resetKey` restarts the clock.
  }, [interval, resetKey, restart, arm, fire]);

  useEffect(() => {
    if (!busy && clock.current.waiting) {
      clock.current.waiting = false;
      // A hidden page leaves the due tick to the visibility handler.
      if (typeof document !== "undefined" && document.visibilityState !== "hidden") fire();
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  return restart;
}

type ReshapeInput = {
  /** The `reshapeDelayMs` option as the consumer passed it. */
  delay: unknown;
  /** The spec has a sort or a filter, so a pushed row can belong elsewhere: `delay` defaults to {@link DEFAULT_RESHAPE_DELAY}. */
  ordered: boolean;
  /** Runs the refresh when a reshape is due. */
  run: () => void;
  /** A request is in flight: a due reshape waits until this turns false and then runs once. */
  busy: boolean;
  /** `false` drops a due reshape. */
  canRun?: (() => boolean) | undefined;
  /** A change cancels the pending reshape: the request it starts fetches the rows anyway. */
  resetKey: string;
  warn: (kind: string, message: string) => void;
};

/** `"stale"` comes from a deferred push, `"soon"` from a stream delete or `reshape()`, `"urgent"` from `reconcileView()` or an immediate push. */
export type ReshapeTrigger = "stale" | "soon" | "urgent";

/**
 * Schedules the refresh that places pushed rows again. With `reshapeDelayMs`, `"stale"` and `"soon"` triggers start or join one
 * timer, so a steady feed reshapes at most once per delay; without it `"stale"` triggers do nothing and `"soon"` runs on the next
 * frame. `"urgent"` always runs on the next frame. A reshape that falls due during a request or while the page is hidden waits and runs once.
 */
export function useReshape({ delay: raw, ordered, run, busy, canRun, resetKey, warn }: ReshapeInput) {
  const { delay, invalid, raised } = readReshapeDelay(raw);
  const staleDelay = delay ?? (raw === undefined && ordered ? DEFAULT_RESHAPE_DELAY : null);
  const live = useRef({ delay, staleDelay, run, busy, canRun, warn });
  useLayoutEffect(() => {
    live.current = { delay, staleDelay, run, busy, canRun, warn };
  });
  const pending = useRef<{ timer: ReturnType<typeof setTimeout> | null; cancelFrame: (() => void) | null; waiting: boolean }>({ timer: null, cancelFrame: null, waiting: false });

  const cancel = useCallback(() => {
    const state = pending.current;
    if (state.timer !== null) clearTimeout(state.timer);
    state.cancelFrame?.();
    state.timer = null;
    state.cancelFrame = null;
    state.waiting = false;
  }, []);

  const due = useCallback(() => {
    const state = pending.current;
    if (live.current.busy || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
      state.waiting = true;
      return;
    }
    state.waiting = false;
    if (!live.current.canRun || live.current.canRun()) live.current.run();
  }, []);

  const request = useCallback(
    (trigger: ReshapeTrigger) => {
      const state = pending.current;
      const ms = trigger === "stale" ? live.current.staleDelay : live.current.delay;
      if (trigger === "stale" || (trigger === "soon" && ms !== null)) {
        if (ms === null || state.timer !== null) return;
        state.timer = setTimeout(() => {
          state.timer = null;
          due();
        }, ms);
        return;
      }
      if (state.cancelFrame !== null) return;
      state.cancelFrame = scheduleFrame(() => {
        state.cancelFrame = null;
        due();
      });
    },
    [due],
  );

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    if (invalid) live.current.warn("reshapeDelayMs", "reshapeDelayMs must be a number of milliseconds above 0, so the reshape delay is off");
    else if (raised) live.current.warn("reshapeDelayMs", `reshapeDelayMs below ${MIN_RESHAPE_DELAY} ms is raised to ${MIN_RESHAPE_DELAY} ms`);
  }, [invalid, raised]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "hidden" && pending.current.waiting) due();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      cancel();
    };
  }, [due, cancel]);

  useEffect(() => {
    cancel();
  }, [resetKey, cancel]);

  useEffect(() => {
    if (!busy && pending.current.waiting) due();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  return { request, cancel };
}

type WiringSave = Parameters<typeof registerServerWiring>[1]["wrapSave"];

/** Registers during render, not in `useMemo`: the React Compiler drops a memo whose result is unused. */
export function useRegisteredWiring(props: { data: readonly unknown[] }, wrapSave: unknown) {
  // the wiring is erased over the row type; each hook passes its own typed wrapSave
  registerServerWiring(props.data, { props, wrapSave: wrapSave as WiringSave });
}
