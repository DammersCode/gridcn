// Every named type that a public barrel export reaches must be importable from that barrel's item or its registry dependencies.
// An SDK barrel may reach anything any barrel exports.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const root = process.cwd();
const ts = createRequire(import.meta.url)("typescript5");
const fail = (message) => {
  console.error(`verify-barrel-reach: ${message}`);
  process.exit(1);
};
const rel = (f) => path.relative(root, f).replace(/\\/g, "/");
const blocks = path.join(root, "registry/default/blocks");
if (!fs.existsSync(blocks)) fail(`no ${rel(blocks)}`);
const barrels = [];
for (const dir of fs.readdirSync(blocks)) {
  for (const suffix of ["", "-sdk", "-shared", "-sdk-shared"]) {
    for (const ext of [".ts", ".tsx"]) {
      const f = path.join(blocks, dir, dir + suffix + ext);
      if (fs.existsSync(f)) barrels.push(f);
    }
  }
}
// Public entry files the docs import that the barrel naming above does not find.
const EXTRA_ROOTS = ["registry/default/blocks/data-grid/tree-data.ts", "registry/default/blocks/data-grid/detail-rows.ts", "registry/default/hooks/use-debounce.ts", "registry/default/lib/is-composing-key.ts"];
for (const f of EXTRA_ROOTS.map((f) => path.join(root, f))) if (fs.existsSync(f)) barrels.push(f);
if (barrels.length === 0) fail("no barrel found");
const isSdk = (f) => path.basename(f).includes("-sdk");

const registry = JSON.parse(fs.readFileSync(path.join(root, "registry.json"), "utf8"));
const itemOfFile = new Map();
const depsOfItem = new Map();
for (const item of registry.items) {
  for (const file of item.files ?? []) itemOfFile.set(file.path, item.name);
  depsOfItem.set(item.name, (item.registryDependencies ?? []).filter((d) => d.includes("/gridcn/")).map((d) => d.split("/").pop()));
}
const itemOf = (f) => itemOfFile.get(rel(f)) ?? path.basename(path.dirname(f));

let configError;
const cfg = ts.getParsedCommandLineOfConfigFile(path.join(root, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) { configError = d; } });
if (!cfg || configError) fail(`tsconfig.json: ${configError ? ts.flattenDiagnosticMessageText(configError.messageText, "\n") : "unreadable"}`);
const program = ts.createProgram(barrels, { ...cfg.options, noEmit: true, incremental: false });
const checker = program.getTypeChecker();
const resolve = (s) => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);

const everyExport = new Set();
const publicByItem = new Map();
const roots = [];
for (const b of barrels) {
  const sf = program.getSourceFile(b);
  const mod = sf && checker.getSymbolAtLocation(sf);
  if (!mod) fail(`${rel(b)} has no module symbol`);
  const item = itemOf(b);
  if (!isSdk(b) && !publicByItem.has(item)) publicByItem.set(item, new Set());
  for (const e of checker.getExportsOfModule(mod)) {
    const t = resolve(e);
    everyExport.add(t);
    if (!isSdk(b)) publicByItem.get(item).add(t);
    roots.push({ barrel: path.basename(b), item, sdk: isSdk(b), name: e.name, sym: t });
  }
}
if (roots.length === 0) fail("the barrels export nothing");

const allowedOfItems = new Map();
function allowedFor(items) {
  const key = [...new Set(items)].sort().join("+");
  if (allowedOfItems.has(key)) return allowedOfItems.get(key);
  const allowed = new Set();
  const seenItems = new Set();
  const visit = (name) => {
    if (seenItems.has(name)) return;
    seenItems.add(name);
    for (const s of publicByItem.get(name) ?? []) allowed.add(s);
    for (const dep of depsOfItem.get(name) ?? []) visit(dep);
  };
  for (const item of items) visit(item);
  allowedOfItems.set(key, allowed);
  return allowed;
}

const isOurs = (d) => {
  const f = d.getSourceFile().fileName.replace(/\\/g, "/");
  return f.includes("/registry/") && !f.includes("node_modules");
};
const keyOf = (sym) => sym.name + " @ " + rel(sym.declarations[0].getSourceFile().fileName);
const TYPE_DECL = ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface | ts.SymbolFlags.Class | ts.SymbolFlags.Enum;
const leaks = new Map();
const inferred = new Map();
const seenByAllowed = new Map();
function visitDecl(decl, via, allowed) {
  if (!seenByAllowed.has(allowed)) seenByAllowed.set(allowed, new Set());
  const seen = seenByAllowed.get(allowed);
  const walk = (n) => {
    if (ts.isBlock(n) && n.parent && (ts.isFunctionLike(n.parent))) return;
    if (n.parent && ts.isArrowFunction(n.parent) && n === n.parent.body) return;
    if (ts.isSatisfiesExpression(n)) return walk(n.expression);
    if (ts.isTypeQueryNode(n)) {
      const target = resolve(checker.getSymbolAtLocation(n.exprName));
      const decl = target?.declarations?.[0];
      if (decl && isOurs(decl) && !allowed.has(target)) {
        const init = ts.isVariableDeclaration(decl) ? decl.initializer : undefined;
        const fnLike = ts.isFunctionDeclaration(decl) || (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)));
        const objOfFns = init && ts.isObjectLiteralExpression(init) && init.properties.every((p) => ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer)));
        if (fnLike || objOfFns) {
          if (!seen.has(target)) {
            seen.add(target);
            if (objOfFns) for (const p of init.properties) { const f = resolve(ts.isShorthandPropertyAssignment(p) ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(p.initializer)); for (const d of f?.declarations ?? []) if (isOurs(d)) visitDecl(d, via + " > " + target.name + "." + f.name, allowed); }
            else visitDecl(decl, via + " > typeof " + target.name, allowed);
            // The walk skips function bodies, so an inferred return type is read from the checker.
            visitType(checker.getTypeOfSymbol(target), via + " > typeof " + target.name, 0, new Set(), allowed);
          }
          return;
        }
      }
    }
    // Pick and Omit keep only some keys, so the checker's resolved type is read instead of the whole source type.
    if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName) && (n.typeName.text === "Pick" || n.typeName.text === "Omit") && !checker.getSymbolAtLocation(n.typeName)?.declarations?.some(isOurs)) {
      visitType(checker.getTypeFromTypeNode(n), via, 0, new Set(), allowed);
      return;
    }
    if (ts.isTypeReferenceNode(n) || ts.isExpressionWithTypeArguments(n) || ts.isTypeQueryNode(n)) {
      const id = ts.isTypeReferenceNode(n) ? n.typeName : ts.isTypeQueryNode(n) ? n.exprName : n.expression;
      const sym = resolve(checker.getSymbolAtLocation(id));
      if (sym && sym.declarations?.length && sym.declarations.some(isOurs)) {
        const isType = sym.flags & TYPE_DECL;
        const isValue = ts.isTypeQueryNode(n) && sym.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.Function);
        if ((isType || isValue) && !allowed.has(sym) && !(sym.flags & ts.SymbolFlags.TypeParameter)) {
          const key = keyOf(sym);
          if (!leaks.has(key)) leaks.set(key, new Set());
          leaks.get(key).add(via);
          if (!seen.has(sym)) {
            seen.add(sym);
            for (const d of sym.declarations) visitDecl(d, via + " > " + sym.name, allowed);
          }
        }
      }
    }
    ts.forEachChild(n, walk);
  };
  if (ts.isClassDeclaration(decl)) {
    for (const m of decl.members) if (!(ts.getCombinedModifierFlags(m) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))) walk(m);
  } else walk(decl);
}
function visitType(t, via, depth, seenT, allowed) {
  if (!t || depth > 6 || seenT.has(t)) return;
  seenT.add(t);
  let named = false;
  for (const s of [t.aliasSymbol, t.symbol]) {
    const r = resolve(s);
    if (r && r.flags & TYPE_DECL && r.declarations?.some(isOurs)) {
      named = true;
      const key = keyOf(r);
      if (!allowed.has(r) && !leaks.has(key) && !inferred.has(key)) inferred.set(key, via);
    }
  }
  if (t.isUnionOrIntersection()) for (const u of t.types) visitType(u, via, depth + 1, seenT, allowed);
  for (const a of t.aliasTypeArguments ?? []) visitType(a, via, depth + 1, seenT, allowed);
  if (t.flags & ts.TypeFlags.Object) for (const a of checker.getTypeArguments?.(t) ?? []) visitType(a, via, depth + 1, seenT, allowed);
  // A named type of ours is checked from its own barrel or reported above.
  if (named) return;
  if (t.flags & ts.TypeFlags.Object) {
    for (const p of checker.getPropertiesOfType(t).slice(0, 200)) { const d = p.valueDeclaration ?? p.declarations?.[0]; if (d) visitType(checker.getTypeOfSymbolAtLocation(p, d), via + "." + p.name, depth + 1, seenT, allowed); }
    for (const sig of [...t.getCallSignatures(), ...t.getConstructSignatures()]) {
      visitType(sig.getReturnType(), via + "()", depth + 1, seenT, allowed);
      for (const p of sig.getParameters()) { const d = p.valueDeclaration; if (d) visitType(checker.getTypeOfSymbolAtLocation(p, d), via + "(" + p.name + ")", depth + 1, seenT, allowed); }
    }
  }
}
const allowedOf = (r) => (r.sdk ? everyExport : allowedFor([r.item]));
for (const r of roots) {
  if (!r.sym.declarations) continue;
  // An add-on that augments a core interface answers for its own declaration.
  for (const d of r.sym.declarations) if (isOurs(d)) visitDecl(d, r.barrel + ":" + r.name, r.sdk ? everyExport : allowedFor([r.item, itemOf(d.getSourceFile().fileName)]));
}
// Inferred pass: unannotated exported consts and functions without a return type.
for (const r of roots) {
  const d = r.sym.valueDeclaration;
  if (!d || !isOurs(d)) continue;
  const unannotated = (ts.isVariableDeclaration(d) && !d.type) || (ts.isFunctionDeclaration(d) && !d.type);
  if (unannotated) visitType(checker.getTypeOfSymbol(r.sym), r.barrel + ":" + r.name, 0, new Set(), allowedOf(r));
}
const found = [...leaks].sort();
for (const [key, via] of inferred) if (!leaks.has(key)) found.push([key, new Set(["inferred: " + via])]);
// Grandfathered: a public barrel that reaches a type only an SDK barrel exports. A type no barrel exports is never listed.
const baselinePath = path.join(root, "scripts/barrel-reach-baseline.json");
const baseline = new Set(fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, "utf8")) : []);
const exportedSomewhere = new Set([...everyExport].filter((s) => s.declarations?.length).map(keyOf));
if (process.argv.includes("--write")) {
  fs.writeFileSync(baselinePath, JSON.stringify(found.map(([key]) => key).filter((key) => exportedSomewhere.has(key)).sort(), null, 2) + "\n");
  process.exit(0);
}
const out = found.filter(([key]) => !(baseline.has(key) && exportedSomewhere.has(key)));
for (const key of baseline) if (!found.some(([k]) => k === key)) out.push([key, new Set(["stale baseline entry, remove it from scripts/barrel-reach-baseline.json"])]);
for (const [key, via] of out) console.error(`barrel reach: ${key} <- ${[...via].slice(0, 2).join(" | ")}`);
if (out.length) process.exit(1);
console.log(`verify-barrel-reach: ok (${barrels.length} barrels, ${roots.length} exports)`);
