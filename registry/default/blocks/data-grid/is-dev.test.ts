// @vitest-environment node
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import * as vm from "node:vm";
import { build } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import { MAX_WARNED_TEXTS, isDev, resetWarnDevOnce, warnDevOnce } from "./is-dev";

describe("isDev", () => {
  it("is true when NODE_ENV is not production", () => {
    expect(isDev()).toBe(true); // vitest runs with NODE_ENV=test
  });

  it("is false when NODE_ENV is production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(isDev()).toBe(false);
    vi.unstubAllEnvs();
  });

  it("falls back to development when the process global is unavailable", () => {
    const real = globalThis.process;
    vi.stubGlobal("process", undefined);
    try {
      expect(isDev()).toBe(true);
    } finally {
      vi.stubGlobal("process", real);
    }
  });
});

describe("isDev in a bundled production build", () => {
  it("reports production when the bundler replaces process.env.NODE_ENV and no process global exists", async () => {
    const result = await build({
      entryPoints: [path.resolve(process.cwd(), "registry/default/blocks/data-grid/is-dev.ts")],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "isDevModule",
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
    });
    const code = result.outputFiles[0]?.text ?? "";
    expect(code).not.toContain("process.env.NODE_ENV");

    // A fresh vm context has no `process` global, like a browser bundle.
    const out: unknown = vm.runInNewContext(`${code}\nisDevModule.isDev();`, {});
    expect(out).toBe(false);
  });
});

// vite is not a root dependency; resolve the copy vitest runs on
const viteUrl = pathToFileURL(createRequire(createRequire(import.meta.url).resolve("vitest/package.json")).resolve("vite")).href;

// a child process, because vite's native plugins break when loaded through vitest's module runner
const runNode = (script: string, env = process.env) => promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { env });

describe("dev-only code on the Vite dev server", () => {
  it("replaces the literal for a browser client with no process global, so warnings stay on", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "is-dev-serve-"));
    await copyFile(path.resolve(process.cwd(), "registry/default/blocks/data-grid/is-dev.ts"), path.join(dir, "is-dev.ts"));
    // no `define`: the replacement under test is the one Vite applies by default
    const config = {
      configFile: false,
      root: dir,
      cacheDir: path.join(dir, ".vite"),
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true, ws: false, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] },
    };
    const script = [
      `import { createServer } from ${JSON.stringify(viteUrl)};`,
      `const server = await createServer(${JSON.stringify(config)});`,
      `const result = await server.transformRequest("/is-dev.ts");`,
      "process.stdout.write(result.code);",
      "await server.close();",
    ].join("\n");
    // vitest sets NODE_ENV=test, which Vite would copy into the replacement
    const { NODE_ENV: _, ...env } = process.env;
    try {
      const { stdout } = await runNode(script, env as NodeJS.ProcessEnv);
      const warn = vi.fn();
      vm.runInNewContext(`${stdout.replace(/^export /gm, "")}\nwarnDev("on");`, { console: { warn } });
      expect(warn).toHaveBeenCalledWith("[data-grid] on");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("dev-only code in a Vite production bundle", () => {
  // one message behind a dev check, and one passed straight to a warn callback
  const warnings = ["is bound to multiple actions", "nothing handles onSortStateChange"];

  async function viteBundle(mode: "production" | "development"): Promise<string> {
    const block = (file: string) => JSON.stringify(path.resolve(process.cwd(), "registry/default/blocks/data-grid", file));
    const dir = await mkdtemp(path.join(tmpdir(), "is-dev-vite-"));
    const entry = path.join(dir, "entry.js");
    await writeFile(
      entry,
      [
        `import { validateSharedBindings } from ${block("keyboard/key-syntax.ts")};`,
        `import { warnUnhandledServerSpec } from ${block("store/server-spec-warning.ts")};`,
        "validateSharedBindings(globalThis.keymap, false);",
        "warnUnhandledServerSpec(globalThis.next, globalThis.prev, globalThis.warn);",
      ].join("\n"),
    );
    const config = {
      configFile: false,
      root: dir,
      publicDir: false,
      logLevel: "silent",
      mode,
      define: { "process.env.NODE_ENV": JSON.stringify(mode) },
      build: {
        outDir: path.join(dir, "dist"),
        minify: true,
        rolldownOptions: { input: entry, output: { entryFileNames: "entry.js" } },
      },
    };
    const script = `import { build } from ${JSON.stringify(viteUrl)};\nawait build(${JSON.stringify(config)});\n`;
    try {
      await runNode(script);
      return await readFile(path.join(dir, "dist", "entry.js"), "utf8");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("keeps the dev warnings in a development bundle", async () => {
    const code = await viteBundle("development");
    for (const warning of warnings) expect(code).toContain(warning);
  }, 60_000);

  it("drops the dev warnings from a production bundle", async () => {
    const code = await viteBundle("production");
    for (const warning of warnings) expect(code).not.toContain(warning);
  }, 60_000);
});

describe("warnDevOnce", () => {
  it("keeps at most MAX_WARNED_TEXTS distinct texts, so texts with counts in them cannot grow the set without end", () => {
    resetWarnDevOnce();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (let index = 0; index < MAX_WARNED_TEXTS + 10; index++) warnDevOnce(`copy covers ${index} cells`);
      warnDevOnce("copy covers 0 cells");
      expect(warn).toHaveBeenCalledTimes(MAX_WARNED_TEXTS);
    } finally {
      warn.mockRestore();
      resetWarnDevOnce();
    }
  });
});
