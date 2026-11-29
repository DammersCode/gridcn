// Lists the feature files a grid without the feature prop still bundles: a runtime import into a feature from outside it, and the esbuild graph of the plain grid entry.
// `--check` fails on any of them and on a plain grid bundle above BUDGET_GZIP_BYTES; without it the script only reports.
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { isTestFile } from "./_lib.mjs";
import { runtimeImports } from "./check-runtime-cycles.mjs";

const root = resolve(".");
const BLOCKS = resolve(root, "registry/default/blocks");
const GRID = "registry/default/blocks/data-grid";
const PLAIN_GRID_ENTRY = `${GRID}/data-grid.tsx`;
const BUDGET_GZIP_BYTES = Infinity;

export const FEATURES = {
  tree: ["tree-data.ts", "store/tree-view-dispatch.ts", "store/tree-index.ts", "store/server-tree-view.ts", "store/tree-shape.ts", "store/tree-announcements.ts", "store/tree-ops.ts", "rows/tree-toggle.tsx", "sort-filter/build-tree-view.ts"],
  detail: ["detail-rows.ts", "store/detail-rows.ts", "rows/detail-row.tsx", "rows/detail-toggle.tsx", "virtualization/use-detail-shadow-mask.ts"],
};

const featureOf = new Map(Object.entries(FEATURES).flatMap(([name, files]) => files.map((file) => [resolve(root, GRID, file), name])));
const rel = (file) => relative(root, file).replaceAll("\\", "/");

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* entry.name === "node_modules" ? [] : sources(path);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") && !isTestFile(entry.name)) yield path;
  }
}

/** Each runtime import that crosses into a feature from a file outside it. */
export function featureLeaks() {
  const leaks = [];
  for (const file of sources(BLOCKS)) {
    const own = featureOf.get(file);
    for (const target of runtimeImports(root, file)) {
      const feature = featureOf.get(target);
      if (feature && feature !== own) leaks.push(`${rel(file)} -> ${rel(target)} (${feature})`);
    }
  }
  return leaks;
}

async function plainGridBundle() {
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [PLAIN_GRID_ENTRY],
    bundle: true,
    write: false,
    metafile: true,
    minify: true,
    format: "esm",
    packages: "external",
    tsconfig: "tsconfig.json",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const code = result.outputFiles[0].contents;
  const bundled = Object.keys(result.metafile.inputs).map((input) => resolve(root, input)).filter((file) => featureOf.has(file));
  return { raw: code.length, gzip: gzipSync(code, { level: 6 }).length, bundled: bundled.map((file) => `${rel(file)} (${featureOf.get(file)})`) };
}

const check = process.argv.includes("--check");
const leaks = featureLeaks();
const bundle = await plainGridBundle();
for (const leak of leaks) console.log(`feature import from outside: ${leak}`);
for (const file of bundle.bundled) console.log(`plain grid bundles: ${file}`);
const overBudget = bundle.gzip > BUDGET_GZIP_BYTES;
console.log(`plain grid bundle (${PLAIN_GRID_ENTRY}, minified, packages external): ${(bundle.raw / 1024).toFixed(1)} KB raw / ${(bundle.gzip / 1024).toFixed(1)} KB gzip${Number.isFinite(BUDGET_GZIP_BYTES) ? `, budget ${(BUDGET_GZIP_BYTES / 1024).toFixed(1)} KB gzip` : ""}`);
if (check && (leaks.length > 0 || bundle.bundled.length > 0 || overBudget)) process.exit(1);
console.log(`verify-feature-closure: ${leaks.length + bundle.bundled.length === 0 && !overBudget ? "ok" : "report only"}`);
