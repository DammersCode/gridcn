// Fails when a grid without the tree or detail prop would bundle feature code: a runtime import into a feature from outside it,
// a feature file in the statically imported chunks of the plain grid entry, or that bundle above BUDGET_GZIP_BYTES.
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { isTestFile } from "./_lib.mjs";
import { runtimeImports } from "./check-runtime-cycles.mjs";

const root = resolve(".");
const BLOCKS = resolve(root, "registry/default/blocks");
const GRID = "registry/default/blocks/data-grid";
const PLAIN_GRID_ENTRY = `${GRID}/data-grid.tsx`;
// 146,083 B measured as first load (the lazy date calendar chunk is not part of it); the headroom of about 1.9 KB stays below the 3.1 KB of the smaller feature, so a feature that leaks back fails it.
const BUDGET_GZIP_BYTES = 144.5 * 1024;
// loaded by dynamic imports, so each is a chunk of its own and not part of the first load the budget measures
const LAZY_CHUNKS = [`${GRID}/cell-types/date-calendar.tsx`, `${GRID}/cell-types/select-editor.tsx`];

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
    splitting: true,
    outdir: "out",
    packages: "external",
    tsconfig: "tsconfig.json",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const { outputs } = result.metafile;
  const [entryPath] = Object.entries(outputs).find(([, output]) => output.entryPoint && resolve(root, output.entryPoint) === resolve(root, PLAIN_GRID_ENTRY));
  const firstLoad = new Set([entryPath]);
  for (const path of firstLoad) for (const edge of outputs[path].imports) if (edge.kind === "import-statement" && outputs[edge.path]) firstLoad.add(edge.path);
  const lazySeparate = LAZY_CHUNKS.every((chunk) => [...firstLoad].every((path) => !(chunk in outputs[path].inputs)) && Object.values(outputs).some((output) => chunk in output.inputs));
  const code = Buffer.concat([...firstLoad].map((path) => result.outputFiles.find((file) => resolve(file.path) === resolve(path)).contents));
  const bundled = Object.values(outputs).flatMap((output) => Object.keys(output.inputs)).map((input) => resolve(root, input)).filter((file) => featureOf.has(file));
  return { lazySeparate, raw: code.length, gzip: gzipSync(code, { level: 6 }).length, bundled: bundled.map((file) => `${rel(file)} (${featureOf.get(file)})`) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const leaks = featureLeaks();
  const bundle = await plainGridBundle();
  const size = `${(bundle.raw / 1024).toFixed(1)} KB raw / ${(bundle.gzip / 1024).toFixed(1)} KB gzip, budget ${(BUDGET_GZIP_BYTES / 1024).toFixed(1)} KB gzip`;
  for (const leak of leaks) console.error(`feature import from outside: ${leak}`);
  for (const file of bundle.bundled) console.error(`${PLAIN_GRID_ENTRY} bundles ${file}`);
  if (!bundle.lazySeparate) console.error(`${LAZY_CHUNKS.join(", ")} must stay a dynamic-import chunk of its own; a static import puts it in the first load`);
  if (bundle.gzip > BUDGET_GZIP_BYTES) console.error(`${PLAIN_GRID_ENTRY} is over its budget: ${size}`);
  if (leaks.length > 0 || bundle.bundled.length > 0 || !bundle.lazySeparate || bundle.gzip > BUDGET_GZIP_BYTES) process.exit(1);
  console.log(`verify-feature-closure: ok (${size})`);
}
