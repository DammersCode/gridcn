import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import picomatch from "picomatch";
import { defineConfig } from "vitest/config";

const root = dirname(fileURLToPath(import.meta.url));

// `GRID_SCALE_BENCH=1` lets the scale bench read the JS heap exactly and force a gc.
const scaleBench = process.env["GRID_SCALE_BENCH"] === "1";

function readBrowserEngine(): "chromium" | "firefox" | "webkit" {
  const engine = process.env["BROWSER_ENGINE"] ?? "chromium";
  if (engine === "chromium" || engine === "firefox" || engine === "webkit") return engine;
  throw new Error(`BROWSER_ENGINE must be chromium, firefox or webkit, not ${engine}`);
}
// `BROWSER_ENGINE=firefox` or `webkit` runs the browser projects there.
const browserEngine = readBrowserEngine();
// A cold page (fresh dependency pre-bundle) connected in 17-24 s idle and in 55, 79 and 161 s under 16 busy processes.
const BROWSER_CONNECT_TIMEOUT_MS = 300_000;
// One array per project: vitest renames an instance in place.
const browserInstances = () => [{ browser: browserEngine }];
// Parallel Firefox pages take the window focus from each other, and the blur closes open editors and ends drags.
const browserFileParallelism = browserEngine !== "firefox";

// per-file branch bars for the pure-lib modules; keys are repo-root-relative file paths.
// Validated at load: a key outside the coverage include, inside an exclude, or naming no file enforces nothing.
const perFileBranchThresholds: Record<string, { branches: number }> = {
  "registry/default/blocks/data-grid/cell-types/cell-types.ts": { branches: 90 },
  "registry/default/blocks/data-grid/columns/column-helpers.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/compact-selection.ts": { branches: 90 },
  "registry/default/blocks/data-grid/sort-filter/default-compare-text.ts": { branches: 90 },
  "registry/default/blocks/data-grid/keyboard/default-keymap.ts": { branches: 90 },
  "registry/default/blocks/data-grid/rows/density.ts": { branches: 90 },
  "registry/default/blocks/data-grid/cell-types/display-text.ts": { branches: 90 },
  "registry/default/blocks/data-grid/sort-filter/find-search-matches.ts": { branches: 90 },
  "registry/default/blocks/data-grid/interaction/history.ts": { branches: 90 },
  "registry/default/blocks/data-grid/keyboard/is-printable-key.ts": { branches: 90 },
  "registry/default/blocks/data-grid/labels.ts": { branches: 90 },
  "registry/default/blocks/data-grid/rows/marker-width.ts": { branches: 90 },
  "registry/default/blocks/data-grid/keyboard/global-shortcuts.ts": { branches: 90 },
  "registry/default/blocks/data-grid/keyboard/match-keymap.ts": { branches: 90 },
  "registry/default/blocks/data-grid/sort-filter/matches-filter.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/offset-selection-for-rows.ts": { branches: 90 },
  "registry/default/blocks/data-grid/clipboard/parse-clipboard.ts": { branches: 90 },
  "registry/default/blocks/data-grid/columns/pin-offsets.ts": { branches: 90 },
  "registry/default/blocks/data-grid/columns/pinned-inset-style.ts": { branches: 90 },
  "registry/default/blocks/data-grid/columns/resolve-column-width.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/select-all-progression.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/select-line-options.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/rects.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/selection-ops.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/line-ops.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/extend-selection.ts": { branches: 90 },
  "registry/default/blocks/data-grid/columns/column-format-helpers.ts": { branches: 90 },
  "registry/default/blocks/data-grid/keyboard/key-syntax.ts": { branches: 90 },
  "registry/default/blocks/data-grid/clipboard/serialize-cells.ts": { branches: 90 },
  "registry/default/blocks/data-grid/sort-filter/build-view-index.ts": { branches: 90 },
  "registry/default/blocks/data-grid/sort-filter/incremental-view-index.ts": { branches: 90 },
  "registry/default/blocks/data-grid/selection/selected-view-rows.ts": { branches: 90 },
  "registry/default/blocks/data-grid-fill/compute-fill-target.ts": { branches: 90 },
  "registry/default/blocks/data-grid-fill/detect-series.ts": { branches: 90 },
  "registry/default/blocks/data-grid-fill/fill-direction.ts": { branches: 90 },
  "registry/default/blocks/data-grid-fill/generate-fill.ts": { branches: 90 },
  "registry/default/blocks/data-grid-context-menu/selection-queries.ts": { branches: 90 },
  "registry/default/blocks/data-grid-context-menu/resolve-context-menu-target.ts": { branches: 90 },
  "registry/default/blocks/data-grid-io/build-imported-rows.ts": { branches: 90 },
  "registry/default/blocks/data-grid-io/export-grid.ts": { branches: 90 },
  "registry/default/blocks/data-grid-io/match-import-column.ts": { branches: 90 },
  "registry/default/blocks/data-grid-io/parse-import-file.ts": { branches: 90 },
  "registry/default/blocks/data-grid-keybindings/action-groups.ts": { branches: 90 },
  "registry/default/blocks/data-grid-keybindings/action-labels.ts": { branches: 90 },
  "registry/default/blocks/data-grid-toolbar/operators-for-column-type.ts": { branches: 90 },
  "registry/default/blocks/data-grid-url-state/filter-operators.ts": { branches: 90 },
  "registry/default/blocks/data-grid-url-state/prefixed-key.ts": { branches: 90 },
  "registry/default/blocks/data-grid-url-state/sort-param.ts": { branches: 90 },
  "registry/default/blocks/data-grid-url-state/filter-param.ts": { branches: 90 },
};

const isShardRun = process.argv.some((arg) => arg.startsWith("--shard"));
const coverageInclude = ["registry/**/*.ts"];
const isCoverageIncluded = picomatch(coverageInclude);
// Files coverage never measures: a threshold key inside these globs would silently enforce nothing.
const coverageExclude = [
  "**/*.test.{ts,tsx}",
  "**/*.browser.test.{ts,tsx}",
  "**/*.type-test.ts",
  "**/*.tsx",
  "registry/**/index.ts",
];
const isCoverageExcluded = picomatch(coverageExclude);

for (const key of Object.keys(perFileBranchThresholds)) {
  if (key.startsWith("./") || key !== posix.normalize(key)) throw new Error(`coverage perFile threshold key is not a normalized repo-relative path: ${key}`);
  if (!isCoverageIncluded(key)) throw new Error(`coverage perFile threshold key matches no coverage include glob: ${key}`);
  if (isCoverageExcluded(key)) throw new Error(`coverage perFile threshold key matches a coverage exclude glob: ${key}`);
  if (!existsSync(join(root, key))) throw new Error(`coverage perFile threshold key matches no file: ${key}`);
}

// @vitejs/plugin-react 6 dropped its `babel` option and ignores it silently, so the compiler
// runs as a separate rolldown-babel pass. Scoped per-project: the default projects stay untransformed.
const reactCompiler = () => babel({ presets: [reactCompilerPreset({ target: "19" })] });

/** Timing tests: a test that asserts a time, a same-run ratio, or a budget lives in a `*perf.test.ts(x)` file. */
// Touch emulation leaves Linux Chromium at `hover: none` for the rest of the page, so this file gets pages of its own.
const COARSE_POINTER_TESTS = "registry/default/blocks/data-grid/test/coarse-pointer.browser.test.tsx";
// The lines are checked at real device pixel ratios. An emulated ratio alone paints blurred lines, so the engine itself starts with the scale.
const BORDER_LINE_TESTS = "registry/default/blocks/data-grid/test/border-lines.browser.test.tsx";
const scaleLaunchOptions = (scale: number) => {
  if (browserEngine === "chromium") return { args: [`--force-device-scale-factor=${scale}`] };
  return browserEngine === "firefox" ? { firefoxUserPrefs: { "layout.css.devPixelsPerPx": String(scale) } } : {};
};
// Safari runs on displays with a whole ratio only.
const scaledInstances = () =>
  (browserEngine === "webkit" ? [1, 2] : [1, 1.25, 1.5, 2]).map((scale) => ({
    browser: browserEngine,
    name: `scale-${scale}`,
    // the test compares its pictures with this scale, so a launch option that stops working fails it
    provide: { displayScale: scale },
    provider: playwright({ launchOptions: scaleLaunchOptions(scale), contextOptions: { deviceScaleFactor: scale } }),
  }));
// CI splits the browser files across jobs; a project with its own exclude ignores the CLI --exclude, so it comes in here.
const ciBrowserExclude = (process.env["BROWSER_EXCLUDE"] ?? "").split(" ").filter(Boolean);
const PERF_TESTS = "**/*perf.test.{ts,tsx}";
// It runs no component code, so a second, compiled run only repeats the first.
const DOCS_GENERATOR_TEST = "tests/docs-generate.test.ts";

const unitTest = {
  // One jsdom env per worker instead of per file (49% of run time); the VM context keeps per-file isolation.
  pool: "vmThreads" as const,
  environment: "jsdom",
  include: ["registry/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
  exclude: ["**/node_modules/**", "**/*.browser.test.{ts,tsx}", "tests/server-query/**", "tests/server-query-postgrest/**"],
  setupFiles: ["./tests/setup.ts"],
  // a cold import of the XLSX or CSV parser under the compiler and a loaded machine passes the default 5 s; the timing assertions have their own bounds
  testTimeout: 20_000,
  // a busy CI runner can miss a wait or a speed bound once; a real failure fails all three runs
  retry: process.env["CI"] === "true" ? 2 : 0,
};

// Timing tests run one file at a time, after the other projects of the run, so no parallel file skews a measurement.
const perfTest = {
  ...unitTest,
  testTimeout: 5_000,
  include: unitTest.include.map((glob) => glob.replace("*.test.", "*perf.test.")),
  fileParallelism: false,
  sequence: { groupOrder: 1 },
};

export default defineConfig({
  plugins: [react()],
  define: {
    // Browser-mode tests run in the page, where `process` is undefined; the CI flag is
    // injected host-side so the perf test can gate its budget like the unit project's CI_FACTOR.
    "import.meta.env.CI": JSON.stringify(process.env["CI"] === "true"),
  },
  resolve: {
    alias: { "@": __dirname },
  },
  // an import Vite finds mid-run makes it re-optimize and reload every open browser test, so list late imports here
  optimizeDeps: { include: ["zustand/vanilla/shallow", "swr/infinite"] },
  test: {
    // Test renders run under StrictMode, as in a Next.js app in development; STRICT_MODE=0 turns it off.
    provide: { strictMode: process.env["STRICT_MODE"] !== "0" },
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "json"],
      include: coverageInclude,
      exclude: coverageExclude,
      // Pure lib modules hold a 90-100% branch bar per file; React glue is not coverage-chased.
      // A shard sees part of the suite; CI checks the thresholds on the merged reports (vitest --merge-reports).
      thresholds: isShardRun ? undefined : {
        // no global floor: hooks/components/examples are intentionally excluded from this gate.
        branches: 0,
        perFile: true,
        ...perFileBranchThresholds,
      },
    },
    projects: [
      {
        extends: true,
        test: { name: "unit", ...unitTest, exclude: [...unitTest.exclude, PERF_TESTS] },
      },
      {
        extends: true,
        test: { name: "unit-perf", ...perfTest },
      },
      {
        extends: true,
        test: {
          // Runs against POSTGREST_URL; it skips when that is unset, and CI fails a run that passed no test.
          name: "postgrest",
          environment: "node",
          include: ["tests/server-query-postgrest/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: "conformance",
          environment: "node",
          include: ["tests/server-query/**/*.test.ts"],
          globalSetup: ["./tests/server-query/prisma/generate.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        extends: true,
        test: {
           name: "browser",
           // shared CI runners flake poll/matcher timeouts; a real failure fails all retries.
           retry: 2,
           include: ["registry/**/*.browser.test.{ts,tsx}"],
           exclude: [COARSE_POINTER_TESTS, BORDER_LINE_TESTS, ...ciBrowserExclude],
           fileParallelism: browserFileParallelism,
           setupFiles: ["./tests/browser-setup.ts"],
          browser: {
            enabled: true,
            headless: true,
            connectTimeout: BROWSER_CONNECT_TIMEOUT_MS,
            // Opt-in: on Windows the trace copy fails with ENOENT on long test names and fails passing tests.
            trace: process.env["VITEST_TRACE"] === "1" ? "retain-on-failure" : "off",
            // vitest v5 auto-assigns a distinct port per browser project (strictPort off by
            // default bumps past any in-use/Windows-reserved port), so no explicit api port.
            provider: playwright(scaleBench ? { launchOptions: { args: ["--js-flags=--expose-gc", "--enable-precise-memory-info"] } } : undefined),
            instances: browserInstances(),
          },
        },
      },
      {
        extends: true,
        test: {
          name: "browser-coarse-pointer",
          retry: 2,
          include: [COARSE_POINTER_TESTS],
          setupFiles: ["./tests/browser-setup.ts"],
          browser: {
            enabled: true,
            headless: true,
            connectTimeout: BROWSER_CONNECT_TIMEOUT_MS,
            trace: process.env["VITEST_TRACE"] === "1" ? "retain-on-failure" : "off",
            provider: playwright(),
            instances: browserInstances(),
          },
        },
      },
      {
        extends: true,
        test: {
          name: "browser-scales",
          retry: 2,
          include: [BORDER_LINE_TESTS],
          setupFiles: ["./tests/browser-setup.ts"],
          browser: {
            enabled: true,
            headless: true,
            connectTimeout: BROWSER_CONNECT_TIMEOUT_MS,
            trace: "off",
            provider: playwright(),
            instances: scaledInstances(),
          },
        },
      },
      // Opt-in mirrors of the unit and browser projects, with the React Compiler wired in.
      // Not part of the default run: `pnpm test:compiler`.
      {
        extends: true,
        plugins: [reactCompiler()],
        test: { name: "unit-compiled", ...unitTest, exclude: [...unitTest.exclude, PERF_TESTS, DOCS_GENERATOR_TEST] },
      },
      {
        extends: true,
        plugins: [reactCompiler()],
        test: { name: "unit-compiled-perf", ...perfTest },
      },
      {
        extends: true,
        plugins: [reactCompiler()],
        test: {
           name: "browser-compiled",
           // shared CI runners flake poll/matcher timeouts; a real failure fails all retries.
           retry: 2,
           include: ["registry/**/*.browser.test.{ts,tsx}"],
           fileParallelism: browserFileParallelism,
           // the axe sweep checks markup and styles, which the compiler does not change; one run in "browser" is enough, and so for the grid lines
           exclude: ["registry/default/examples/open-states-axe.browser.test.tsx", COARSE_POINTER_TESTS, BORDER_LINE_TESTS, ...ciBrowserExclude],
           setupFiles: ["./tests/browser-setup.ts"],
          browser: {
            enabled: true,
            headless: true,
            connectTimeout: BROWSER_CONNECT_TIMEOUT_MS,
            // Opt-in: on Windows the trace copy fails with ENOENT on long test names and fails passing tests.
            trace: process.env["VITEST_TRACE"] === "1" ? "retain-on-failure" : "off",
            provider: playwright(),
            instances: browserInstances(),
          },
        },
      },
      {
        extends: true,
        plugins: [reactCompiler()],
        test: {
          name: "browser-coarse-pointer-compiled",
          retry: 2,
          include: [COARSE_POINTER_TESTS],
          setupFiles: ["./tests/browser-setup.ts"],
          browser: {
            enabled: true,
            headless: true,
            connectTimeout: BROWSER_CONNECT_TIMEOUT_MS,
            trace: process.env["VITEST_TRACE"] === "1" ? "retain-on-failure" : "off",
            provider: playwright(),
            instances: browserInstances(),
          },
        },
      },
    ],
  },
});
