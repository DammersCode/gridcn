#!/usr/bin/env node
// Fails when registry source imports another item outside its block-root barrel, when the core imports an add-on, or when a server-safe entry reaches a directive or a client package.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isTestFile } from "./_lib.mjs";
import { serverClosure } from "./server-closure.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf8"));
const REGISTRY_BLOCK_ITEMS = registry.items.filter((item) => item.type === "registry:block").map((item) => item.name);
// data-grid/data-grid-sdk is the core's add-on-facing SDK barrel (first-party add-ons import it;
// consumers use data-grid/data-grid); data-grid-sdk-shared is its server-safe part. pagination-math is the pagination add-on's shared helper module (not in its public barrel).
const ALLOWED_BARRELS = new Set([...REGISTRY_BLOCK_ITEMS.map((item) => `${item}/${item}`), "data-grid/data-grid-sdk", "data-grid/data-grid-sdk-shared", "data-grid-pagination/pagination-math", "data-grid-server-query/data-grid-server-query-sdk"]);

const BLOCKS_ROOT = join(root, "registry", "default", "blocks");
const IMPORT_RE = /(?:from\s+|import\s+)["']([^"']+)["']/g;

function* walk(dir) {
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !isTestFile(entry.name)) {
      yield join(entry.parentPath, entry.name);
    }
  }
}

const violations = [];

for (const file of walk(BLOCKS_ROOT)) {
  const rel = relative(root, file).split("\\").join("/");
  const inCore = rel.startsWith("registry/default/blocks/data-grid/");
  const content = readFileSync(file, "utf8");

  content.split("\n").forEach((line, i) => {
    for (const match of line.matchAll(IMPORT_RE)) {
      const spec = match[1];
      if (!spec.startsWith("@/registry/default/blocks/")) continue;
      const rest = spec.slice("@/registry/default/blocks/".length);

      if (rest.startsWith("data-grid-") && inCore) {
        violations.push(`${rel}:${i + 1}: core data-grid imports an add-on item (${spec}) — dependencies flow add-on -> core, never the reverse.`);
      }
      const segments = rest.split("/");
      if (segments.length >= 2 && !ALLOWED_BARRELS.has(rest)) {
        violations.push(`${rel}:${i + 1}: cross-item registry import must go through the target item's block-root barrel, e.g. @/registry/default/blocks/<item>/<item> (got ${spec}).`);
      }
    }
  });
}

const SERVER_SAFE_ENTRIES = [
  "data-grid/data-grid-shared.ts",
  "data-grid/data-grid-sdk-shared.ts",
  "data-grid-server/parse-server-spec.ts",
  "data-grid-server-query/data-grid-server-query-sdk.ts",
  ...REGISTRY_BLOCK_ITEMS.filter((item) => item.startsWith("data-grid-server-query")).map((item) => `${item}/${item}.ts`),
];
// Server code calls the parsers through this barrel; its hooks reach the server only as client references.
const CLIENT_BOUNDARY_ENTRIES = new Set(["data-grid-server/data-grid-server.ts"]);
SERVER_SAFE_ENTRIES.push(...CLIENT_BOUNDARY_ENTRIES);
const moduleState = new Set();
for (const entry of SERVER_SAFE_ENTRIES) {
  const { errors, state } = serverClosure(root, join(BLOCKS_ROOT, entry), { clientBoundary: CLIENT_BOUNDARY_ENTRIES.has(entry) });
  for (const error of errors) violations.push(`${error} (in the server-safe closure of ${entry})`);
  for (const line of state) moduleState.add(line);
}

if (violations.length > 0) {
  console.error(`\nIMPORT BOUNDARY VIOLATIONS (${violations.length}):\n${violations.join("\n")}\n`);
  process.exit(1);
}
// Next.js loads a module once per layer, so each state below is separate on the server and in the browser.
for (const line of moduleState) console.log(`server-safe closure, module-level state: ${line}`);
console.log(`Import boundaries: no cross-item import outside block-root barrels; core imports no add-ons; ${SERVER_SAFE_ENTRIES.length} server-safe entries reach no client code.`);
