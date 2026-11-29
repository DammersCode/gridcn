// The runtime import closure of a server-safe entry: what breaks it in a Server Component, and the module-level state it holds.
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { resolveSpecifier, stripComments } from "./check-runtime-cycles.mjs";

// Only `import type` and `export type` are skipped: under verbatimModuleSyntax an inline `{ type X }` import stays as a side-effect import.
const IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;
const DIRECTIVE = /^\s*["']use (?:client|server)["']/m;
const CLIENT_ONLY = /^(?:react|react-dom|zustand)(?:\/|$)|^@base-ui\/|^@\/lib\/|^@\/components\//;
// shortcut: reads only top-level let/var and `new` collections or Intl objects, skips UPPER_CASE constants and misses `{}`/`[]` caches; parse with a tokenizer if one slips by.
const MODULE_STATE =/^(?:export\s+)?(?:let|var)\s+\w+|^(?:export\s+)?const\s+(?![A-Z][A-Z0-9_]*\b)\w+[^=\n]*=\s*new\s+(?:WeakMap|WeakSet|WeakRef|Map|Set|Intl\.\w+)\b/gm;

/** Walks the runtime imports from `entry`; `errors` break a server import, `state` lists module-level caches and collators. */
export function serverClosure(root, entry) {
  const rel = (file) => relative(root, file).replaceAll("\\", "/");
  const errors = [];
  const state = [];
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = stripComments(readFileSync(file, "utf8"));
    if (DIRECTIVE.test(text)) errors.push(`${rel(file)}: has a "use client" or "use server" directive`);
    for (const match of text.matchAll(MODULE_STATE)) state.push(`${rel(file)}: ${match[0].trim()}`);
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      if (CLIENT_ONLY.test(spec)) errors.push(`${rel(file)}: imports ${spec}`);
      else if (spec.startsWith(".") || spec.startsWith("@/registry/")) {
        const target = resolveSpecifier(root, file, spec);
        if (target) visit(target);
        else errors.push(`${rel(file)}: cannot resolve ${spec}`);
      }
    }
  };
  visit(entry);
  return { files: [...seen].map(rel), errors, state };
}
