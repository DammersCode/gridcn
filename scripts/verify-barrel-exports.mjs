// A barrel of the core or an add-on exports what the docs teach. A value name missing from content/docs needs an entry in
// scripts/barrel-exports-baseline.json (grandfathered names only); a baseline name the docs mention fails as stale. Run with --write to regenerate the baseline.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const blocks = join(root, "registry", "default", "blocks");
const baselinePath = join(root, "scripts", "barrel-exports-baseline.json");

function* walk(dir, pattern) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full, pattern);
    else if (pattern.test(entry.name)) yield full;
  }
}

export function barrelValueNames(source) {
  const names = [...source.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)].map((match) => match[1]);
  for (const match of source.matchAll(/export\s*\{([^}]*)\}\s*from/g)) {
    for (const part of match[1].split(",")) {
      const item = part.trim();
      if (!item || item.startsWith("type ")) continue;
      names.push(item.split(/\s+as\s+/).pop().trim());
    }
  }
  return names;
}

function undocumentedExports() {
  const docs = [...walk(join(root, "content", "docs"), /\.mdx$/)].map((file) => readFileSync(file, "utf8")).join("\n");
  const undocumented = {};
  for (const dir of readdirSync(blocks, { withFileTypes: true })) {
    if (!dir.isDirectory() || !(dir.name === "data-grid" || dir.name.startsWith("data-grid-"))) continue;
    // An `-sdk` barrel is the plugin author's import surface, keyed apart so its baseline cannot mask the main barrel.
    for (const key of [dir.name, `${dir.name}-sdk`, `${dir.name}-shared`, `${dir.name}-sdk-shared`]) {
      const barrel = [".ts", ".tsx"].map((ext) => join(blocks, dir.name, `${key}${ext}`)).find(existsSync);
      if (!barrel) continue;
      const missing = barrelValueNames(readFileSync(barrel, "utf8")).filter((name) => !new RegExp(String.raw`\b${name}\b`).test(docs));
      if (missing.length > 0) undocumented[key] = missing.sort();
    }
  }
  return undocumented;
}

/** Problems for the undocumented barrel exports (`{ block: names }`) against the baseline of the same shape. */
export function barrelProblems(undocumented, baseline) {
  const problems = [];
  for (const [block, names] of Object.entries(undocumented)) {
    for (const name of names) {
      if (!(baseline[block] ?? []).includes(name)) problems.push(`${block} exports ${name}, which content/docs never mentions. Document it or take it off the barrel.`);
    }
  }
  for (const [block, names] of Object.entries(baseline)) {
    for (const name of names) {
      if (!(undocumented[block] ?? []).includes(name)) problems.push(`the baseline lists ${block} ${name}, which the docs mention or the barrel no longer exports. Remove it from scripts/barrel-exports-baseline.json.`);
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const undocumented = undocumentedExports();
  if (process.argv.includes("--write")) {
    writeFileSync(baselinePath, `${JSON.stringify(undocumented, null, 2)}\n`);
    console.log("verify-barrel-exports: baseline written");
    process.exit(0);
  }
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
  const problems = barrelProblems(undocumented, baseline);
  if (problems.length > 0) {
    console.error(`verify-barrel-exports: ${problems.length} problem(s)\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log("verify-barrel-exports: ok");
}
