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
// 152,755 B measured as first load with the checkSubtree seam (feat e3326bdc2 alone: 147,899 B), the robustness fixes, and the i18n lane (date reader 564 B, checkbox labels 117 B, rest 59 B; feat 150,022 B), and paste rows (749 B: growForPaste, appended rows in applyCellUpdates, the gate; kept details 149 B in body.tsx), and the incremental row layout (523 B in store/row-heights.ts and virtualization/row-geometry.ts), copy headers (58 B), the measured detail height (41 B in store/detail-rows.ts and store/row-heights.ts), the review fixes (104 B: the paste regrow check, the Activity lookup), and the spread state copy (50 B: spreadSet in store/group-view.ts, the store.setState wrap in store/create-store.ts), without the import() chunks of LAZY_CHUNKS. Merged a11y keys (+320 B) and prior-art features (paste rows, kept details, incremental row layout, copy headers, auto detail height: +1,623 B) are included. Once-per-grid column function reports: +18 B (152,755 to 152,773 B measured). The code quality fixes of the core: -704 B (152,773 to 152,069 B measured). Merged with the feat tip 49f30c0bf: -1 B (152,068 B measured). Lane scan-tree (from 152,068 B): tree check gate moved into the tree feature (checked-rows.ts, tree-ops.ts) -2 B, row-heights.ts warnings and ctx.rowHeight +11 B, view-follow.ts carry without a guard -6 B, check-actions.ts seeded range base -6 B; 152,065 B. Merges after it raised the budget to 153,630 B. Lane fix-perf-features (153,630 to 154,672 B): getRowHeight "auto" (rows/auto-row-height.tsx, rows/measure-size.ts, store/row-heights.ts), the per-row CellBoundaryGate (rows/render-boundary.tsx, body.tsx, cell.tsx), and the scroll-up anchor (virtualization/scroll-anchor.ts), the moved-row and "auto" flip checks in store/row-heights.ts: +1,042 B; 154,672 B. Lane fix-types-core: typed reads through lib/typed.ts (at, getOrThrow, invariant) in place of non-null assertions and the cast removals (sealFeature, the Activity lookup, the seed guard), +768 B over 153,630 B before this merge; 155,517 B measured after it. Pass-2 review fixes (first-write copies in data-write, isRecord in labels and the layout sanitizer, the Activity symbol guard, the matcher array check): +50 B; 155,567 B. Lane fix-mount-perf: the write, check, group, and search actions build on their first call (store/lazy-actions.ts forwarders 1,146 B file gzip, store/create-store.ts -26 B file gzip): +435 B; 156,002 B. The inspector fixes (stream hold closure): +4 B; 156,006 B.
const BUDGET_GZIP_BYTES = 156_006;
// loaded by dynamic imports, so each is a chunk of its own and not part of the first load the budget measures
const LAZY_CHUNKS = [`${GRID}/cell-types/date-calendar.tsx`, `${GRID}/cell-types/select-editor.tsx`];

export const FEATURES = {
  tree: ["tree-data.ts", "store/tree-view-dispatch.ts", "store/tree-index.ts", "store/server-tree-view.ts", "store/tree-shape.ts", "store/tree-announcements.ts", "store/tree-ops.ts", "store/tree-checks.ts", "rows/tree-lead.tsx", "sort-filter/build-tree-view.ts"],
  detail: ["detail-rows.ts", "store/detail-state.ts", "rows/detail-row.tsx", "rows/detail-toggle.tsx", "virtualization/use-detail-shadow-mask.ts"],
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

/** The entry output and the outputs it imports statically, and each lazy chunk problem: an import() chunk missing from `lazyChunks`, or a listed module in the first load or in no output. */
export function classifyChunks(outputs, entryPath, lazyChunks = LAZY_CHUNKS) {
  const firstLoad = new Set([entryPath]);
  for (const path of firstLoad) for (const edge of outputs[path].imports) if (edge.kind === "import-statement" && outputs[edge.path]) firstLoad.add(edge.path);
  const problems = [];
  for (const [path, output] of Object.entries(outputs)) {
    if (output.entryPoint && path !== entryPath && !lazyChunks.includes(output.entryPoint)) problems.push(`${output.entryPoint} loads by import() but is not in LAZY_CHUNKS, so the budget does not see it`);
  }
  for (const chunk of lazyChunks) {
    if ([...firstLoad].some((path) => chunk in outputs[path].inputs)) problems.push(`${chunk} must stay a dynamic-import chunk of its own; a static import puts it in the first load`);
    else if (!Object.values(outputs).some((output) => chunk in output.inputs)) problems.push(`${chunk} is in no output; drop it from LAZY_CHUNKS`);
  }
  return { firstLoad, problems };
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
  const { firstLoad, problems } = classifyChunks(outputs, entryPath);
  const code = Buffer.concat([...firstLoad].map((path) => result.outputFiles.find((file) => resolve(file.path) === resolve(path)).contents));
  const bundled = Object.values(outputs).flatMap((output) => Object.keys(output.inputs)).map((input) => resolve(root, input)).filter((file) => featureOf.has(file));
  return { problems, raw: code.length, gzip: gzipSync(code, { level: 6 }).length, bundled: bundled.map((file) => `${rel(file)} (${featureOf.get(file)})`) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const leaks = featureLeaks();
  const bundle = await plainGridBundle();
  const size = `${(bundle.raw / 1024).toFixed(1)} KB raw / ${(bundle.gzip / 1024).toFixed(1)} KB gzip (${bundle.gzip} B), budget ${(BUDGET_GZIP_BYTES / 1024).toFixed(1)} KB gzip`;
  for (const leak of leaks) console.error(`feature import from outside: ${leak}`);
  for (const file of bundle.bundled) console.error(`${PLAIN_GRID_ENTRY} bundles ${file}`);
  for (const problem of bundle.problems) console.error(problem);
  if (bundle.gzip > BUDGET_GZIP_BYTES) console.error(`${PLAIN_GRID_ENTRY} is over its budget: ${size}`);
  if (leaks.length > 0 || bundle.bundled.length > 0 || bundle.problems.length > 0 || bundle.gzip > BUDGET_GZIP_BYTES) process.exit(1);
  console.log(`verify-feature-closure: ok (${size})`);
}
