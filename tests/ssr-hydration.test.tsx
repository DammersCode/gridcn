// @vitest-environment node
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { builtinEnvironments } from "vitest/runtime";

// The demo mounts the Next app router adapter; outside Next the testing adapter stands in for the router.
vi.mock("nuqs/adapters/next/app", async () => {
  const { NuqsTestingAdapter } = await import("nuqs/adapters/testing");
  return { NuqsAdapter: NuqsTestingAdapter };
});

const modules = import.meta.glob<Record<string, unknown>>("../registry/default/examples/*-demo.tsx");
const demos = Object.keys(modules).map((path) => path.replace(/^.*\//, "").replace(/\.tsx$/, ""));
const serverHtml = new Map<string, string>();

function Planted(): ReactNode {
  return <p>{typeof window === "undefined" ? "server" : "client"}</p>;
}

async function demoOf(name: string): Promise<ComponentType> {
  const mod = await modules[`../registry/default/examples/${name}.tsx`]!();
  const Demo = Object.values(mod).find((value): value is ComponentType => typeof value === "function");
  if (!Demo) throw new Error(`no component in ${name}`);
  return Demo;
}

describe("every demo renders on the server", () => {
  // the first demo import transforms the whole grid module graph; warm it here so each demo keeps its own budget
  beforeAll(async () => {
    await demoOf(demos[0]!);
  }, 180_000);

  it("finds the demos", () => {
    expect(demos.length).toBeGreaterThan(90);
    serverHtml.set("planted", renderToString(<Planted />));
  });

  it.each(demos)("%s", { timeout: 30_000 }, async (name) => {
    serverHtml.set(name, renderToString(createElement(await demoOf(name))));
  });
});

// Browser APIs jsdom lacks; every browser has them. Every grid observes its size, so the last test lists only the demos that read another one.
const stubbed = new Set<string>();
let current = "";

describe("every demo hydrates its server HTML without a mismatch", () => {
  let teardown: ((global: typeof globalThis) => unknown) | undefined;
  let hydrate: (node: ReactNode) => Promise<string[]>;

  beforeAll(async () => {
    ({ teardown } = await builtinEnvironments.jsdom.setup(globalThis, {}));
    class StubObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal("ResizeObserver", StubObserver);
    vi.stubGlobal(
      "IntersectionObserver",
      class extends StubObserver {
        override observe() {
          stubbed.add(`${current}: IntersectionObserver`);
        }
      },
    );
    vi.stubGlobal("matchMedia", (media: string) => {
      stubbed.add(`${current}: matchMedia`);
      return { matches: false, media, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // the client imports every module again, now with `window` and `document`
    vi.resetModules();
    const { act } = await import("react");
    const { hydrateRoot } = await import("react-dom/client");
    hydrate = async (node) => {
      const errors: string[] = [];
      const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(" ")));
      const host = document.createElement("div");
      // the HTML is the demo's own server render
      host.innerHTML = serverHtml.get(current) ?? "";
      document.body.appendChild(host);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
      try {
        let root: ReturnType<typeof hydrateRoot> | undefined;
        await act(async () => {
          root = hydrateRoot(host, node, { onRecoverableError: (error) => void errors.push(`recoverable: ${error instanceof Error ? error.message : String(error)}`) });
        });
        await act(() => vi.advanceTimersByTimeAsync(20));
        await act(async () => root?.unmount());
      } finally {
        vi.useRealTimers();
        spy.mockRestore();
        host.remove();
      }
      return errors.filter((message) => /hydrat|did not match|recoverable/i.test(message));
    };
    // the reset re-imports the module graph, as the warm-up hook above does, so it gets the same budget
  }, 180_000);

  afterAll(async () => {
    await teardown?.(globalThis);
    vi.unstubAllGlobals();
  });

  it("catches a planted mismatch", async () => {
    current = "planted";
    const { createElement: create } = await import("react");
    expect((await hydrate(create(Planted))).join("\n")).toMatch(/hydrat/i);
  });

  it.each(demos)("%s", { timeout: 30_000 }, async (name) => {
    current = name;
    const { createElement: create } = await import("react");
    expect(await hydrate(create(await demoOf(name)))).toEqual([]);
  });

  it("lists the demos that read a stubbed browser API", () => {
    expect([...stubbed].sort()).toMatchInlineSnapshot(`
      [
        "data-grid-bulk-actions-demo: matchMedia",
        "data-grid-error-toasts-demo: matchMedia",
        "data-grid-stream-rate-demo: IntersectionObserver",
        "data-grid-validation-demo: matchMedia",
      ]
    `);
  });
});
