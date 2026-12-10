import { act, createElement, useEffect, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Demos without SWR, TanStack Query, or the Next router: those libraries keep their own cache timers.
const DEMOS = [
  "data-grid-demo",
  "data-grid-performance-demo",
  "data-grid-custom-cell-demo",
  "data-grid-clipboard-demo",
  "data-grid-fill-patterns-demo",
  "data-grid-history-demo",
  "data-grid-row-grouping-demo",
  "data-grid-tree-data-demo",
  "data-grid-detail-panel-demo",
  "data-grid-pinned-rows-demo",
  "data-grid-context-menu-demo",
  "data-grid-stream-rate-demo",
  "data-grid-multi-select-demo",
  "data-grid-date-time-demo",
  "data-grid-comments-demo",
  "data-grid-views-demo",
  "data-grid-write-ack-demo",
  "data-grid-lazy-demo",
];
const CYCLES = 20;
const modules = import.meta.glob<Record<string, unknown>>("../registry/default/examples/*-demo.tsx");

// A residue counts when the grid's own source scheduled it; library caches and React internals do not.
let ownAll = false;
const ownedByGrid = () => ownAll || /[\\/]registry[\\/]/.test(new Error().stack ?? "");

type Live = { listeners: Map<string, number>; timers: Map<unknown, number>; shortTimers: Map<unknown, number>; intervals: Set<unknown>; frames: Set<number>; observers: number };
const live: Live = { listeners: new Map(), timers: new Map(), shortTimers: new Map(), intervals: new Set(), frames: new Set(), observers: 0 };
const restore: (() => void)[] = [];

function patch<T extends object, K extends keyof T>(target: T, key: K, wrap: (original: T[K]) => T[K]): void {
  const original = target[key];
  target[key] = wrap(original);
  restore.push(() => {
    target[key] = original;
  });
}

function residue() {
  return {
    listeners: [...live.listeners].filter(([, n]) => n > 0).map(([key, n]) => `${key} x${n}`),
    timers: live.timers.size,
    intervals: live.intervals.size,
    frames: live.frames.size,
    shortTimers: live.shortTimers.size,
    observers: live.observers,
  };
}

beforeAll(() => {
  const ids = new WeakMap<object, number>();
  let nextId = 0;
  const keyOf = (target: EventTarget, type: string, fn: unknown) => {
    const handler = typeof fn === "object" || typeof fn === "function" ? fn : null;
    let id = handler ? ids.get(handler) : -1;
    if (handler && id === undefined) ids.set(handler, (id = nextId++));
    return `${target === window ? "window" : "document"}:${type}#${id}`;
  };
  for (const target of [window, document] as EventTarget[]) {
    patch(target, "addEventListener", (add) => function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | AddEventListenerOptions) {
      if (ownedByGrid()) live.listeners.set(keyOf(target, type, fn), (live.listeners.get(keyOf(target, type, fn)) ?? 0) + 1);
      add.call(this, type, fn, opts);
    });
    patch(target, "removeEventListener", (remove) => function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | EventListenerOptions) {
      const key = keyOf(target, type, fn);
      const n = live.listeners.get(key) ?? 0;
      if (n > 0) live.listeners.set(key, n - 1);
      remove.call(this, type, fn, opts);
    });
  }
  patch(globalThis, "setTimeout", (set) => ((fn: () => void, ms?: number, ...args: unknown[]) => {
    const owned = ownedByGrid();
    const handle: ReturnType<typeof setTimeout> = set(() => {
      live.timers.delete(handle);
      live.shortTimers.delete(handle);
      fn(...(args as []));
    }, ms);
    if (owned && (ms ?? 0) >= 1000) live.timers.set(handle, performance.now() + (ms ?? 0));
    else if (owned) live.shortTimers.set(handle, performance.now() + (ms ?? 0));
    return handle;
  }) as typeof setTimeout);
  patch(globalThis, "clearTimeout", (clear) => ((handle: Parameters<typeof clearTimeout>[0]) => {
    live.timers.delete(handle);
    live.shortTimers.delete(handle);
    clear(handle);
  }));
  patch(globalThis, "setInterval", (set) => ((fn: () => void, ms?: number, ...args: unknown[]) => {
    const handle = set(fn, ms, ...args);
    if (ownedByGrid()) live.intervals.add(handle);
    return handle;
  }) as typeof setInterval);
  patch(globalThis, "clearInterval", (clear) => ((handle: Parameters<typeof clearInterval>[0]) => {
    live.intervals.delete(handle);
    clear(handle);
  }));
  patch(window, "requestAnimationFrame", (request) => (callback: FrameRequestCallback) => {
    const owned = ownedByGrid();
    const handle = request((time) => {
      live.frames.delete(handle);
      callback(time);
    });
    if (owned) live.frames.add(handle);
    return handle;
  });
  patch(window, "cancelAnimationFrame", (cancel) => (handle: number) => {
    live.frames.delete(handle);
    cancel(handle);
  });
  class CountingObserver {
    private count = 0;
    observe() {
      this.count++;
      live.observers++;
    }
    unobserve() {
      if (this.count === 0) return;
      this.count--;
      live.observers--;
    }
    disconnect() {
      live.observers -= this.count;
      this.count = 0;
    }
    takeRecords() {
      return [];
    }
  }
  patch(globalThis as { ResizeObserver?: unknown }, "ResizeObserver", () => CountingObserver);
  patch(globalThis as { IntersectionObserver?: unknown }, "IntersectionObserver", () => CountingObserver);
  patch(window, "matchMedia", () => (query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }));
});

afterAll(() => {
  for (const undo of restore.reverse()) undo();
});

/** Turns the event loop up to 125 times for the grid's pending frames and short timers; a loop that re-arms forever shows in residue(). */
async function settle(pending = () => live.frames.size + live.shortTimers.size > 0) {
  // stops 500 ms before a leaked tracked timer could fire and clear itself
  for (let turn = 0; turn < 125 && pending() && performance.now() < Math.min(...live.timers.values()) - 500; turn++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 4)));
  }
}

/** Runs the frames armed at mount and the grid timers due within 20 ms. */
function afterMountWork() {
  const horizon = performance.now() + 20;
  const frames = [...live.frames];
  return settle(() => frames.some((frame) => live.frames.has(frame)) || [...live.shortTimers.values()].some((due) => due <= horizon));
}

async function mountAndUnmount(Demo: ComponentType) {
  const host = document.createElement("div");
  host.style.height = "600px";
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Demo)));
  await afterMountWork();
  await act(async () => root.unmount());
  host.remove();
}

function resetCounts() {
  live.listeners.clear();
  live.timers.clear();
  live.intervals.clear();
  live.frames.clear();
  live.observers = 0;
}

describe("the leak counters", () => {
  it("catch a listener, a timer, an interval, a frame, and an observer left behind", async () => {
    const onResize = () => {};
    let stop = () => {};
    function Leaky() {
      useEffect(() => {
        window.addEventListener("resize", onResize);
        const timer = setTimeout(() => {}, 5000);
        const interval = setInterval(() => {}, 5000);
        let frame = 0;
        const loop = () => {
          frame = requestAnimationFrame(loop);
        };
        loop();
        new ResizeObserver(() => {}).observe(document.body);
        stop = () => {
          window.removeEventListener("resize", onResize);
          clearTimeout(timer);
          clearInterval(interval);
          cancelAnimationFrame(frame);
        };
      }, []);
      return null;
    }
    ownAll = true;
    resetCounts();
    await mountAndUnmount(Leaky);
    ownAll = false;
    expect(residue()).toEqual({ listeners: expect.arrayContaining([expect.stringContaining("window:resize")]), timers: 1, intervals: 1, frames: 1, shortTimers: 0, observers: 1 });
    stop();
    resetCounts();
  });

  it("catch a listener that a mount frame adds and the unmount never removes", async () => {
    const onMounted = () => {};
    function Measured() {
      useEffect(() => {
        const frame = requestAnimationFrame(() => window.addEventListener("mounted", onMounted));
        return () => cancelAnimationFrame(frame);
      }, []);
      return null;
    }
    ownAll = true;
    resetCounts();
    await mountAndUnmount(Measured);
    ownAll = false;
    expect(residue().listeners).toEqual(expect.arrayContaining([expect.stringContaining("window:mounted")]));
    window.removeEventListener("mounted", onMounted);
    resetCounts();
  });

  it("catch a short timer that re-arms itself forever", async () => {
    let running = true;
    function Polling() {
      useEffect(() => {
        const poll = () => void (running && setTimeout(poll, 10));
        poll();
      }, []);
      return null;
    }
    ownAll = true;
    resetCounts();
    await mountAndUnmount(Polling);
    await settle();
    ownAll = false;
    expect(residue().shortTimers).toBe(1);
    running = false;
    await settle();
    resetCounts();
  });

  it("catch a listener that a short timer adds after unmount", async () => {
    const onLate = () => {};
    function Late() {
      useEffect(() => () => void setTimeout(() => window.addEventListener("late", onLate), 30), []);
      return null;
    }
    ownAll = true;
    resetCounts();
    await mountAndUnmount(Late);
    await settle();
    ownAll = false;
    expect(residue().listeners).toEqual(expect.arrayContaining([expect.stringContaining("window:late")]));
    window.removeEventListener("late", onLate);
    resetCounts();
  });
});

describe("the ownership filter", () => {
  it("counts what a mounted grid holds", { timeout: 60_000 }, async () => {
    const mod = await modules["../registry/default/examples/data-grid-demo.tsx"]!();
    const Demo = Object.values(mod).find((value): value is ComponentType => typeof value === "function")!;
    resetCounts();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Demo)));
    const held = residue();
    await act(async () => root.unmount());
    host.remove();
    expect(held.observers + held.listeners.length).toBeGreaterThan(0);
  });
});

describe("a demo leaves nothing of the grid behind after unmount", () => {
  it.each(DEMOS)("%s, mounted and unmounted 20 times", { timeout: 120_000 }, async (name) => {
    const load = modules[`../registry/default/examples/${name}.tsx`];
    if (!load) throw new Error(`no demo ${name}`);
    const mod = await load();
    const Demo = Object.values(mod).find((value): value is ComponentType => typeof value === "function");
    if (!Demo) throw new Error(`no component in ${name}`);
    // the first mount runs module-level setup once
    await mountAndUnmount(Demo);
    await settle();
    resetCounts();
    for (let i = 0; i < CYCLES; i++) await mountAndUnmount(Demo);
    await settle();
    expect(residue()).toEqual({ listeners: [], timers: 0, intervals: 0, frames: 0, shortTimers: 0, observers: 0 });
  });
});
