// Every named type that a barrel export reaches must be exported by a barrel.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const root = process.cwd();
const ts = createRequire(import.meta.url)("typescript5");
const blocks = path.join(root, "registry/default/blocks");
const barrels = [];
for (const dir of fs.readdirSync(blocks)) {
  for (const suffix of ["", "-sdk", "-shared", "-sdk-shared"]) {
    for (const ext of [".ts", ".tsx"]) {
      const f = path.join(blocks, dir, dir + suffix + ext);
      if (fs.existsSync(f)) barrels.push(f);
    }
  }
}
const cfg = ts.getParsedCommandLineOfConfigFile(path.join(root, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} });
const program = ts.createProgram(barrels, { ...cfg.options, noEmit: true, incremental: false });
const checker = program.getTypeChecker();
const resolve = (s) => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
const exported = new Set();
const roots = [];
for (const b of barrels) {
  const sf = program.getSourceFile(b);
  const mod = checker.getSymbolAtLocation(sf);
  if (!mod) continue;
  for (const e of checker.getExportsOfModule(mod)) {
    const t = resolve(e);
    exported.add(t);
    roots.push({ barrel: path.basename(b), name: e.name, sym: t });
  }
}
const isOurs = (d) => {
  const f = d.getSourceFile().fileName.replace(/\\/g, "/");
  return f.includes("/registry/") && !f.includes("node_modules");
};
const TYPE_DECL = ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface | ts.SymbolFlags.Class | ts.SymbolFlags.Enum;
const leaks = new Map();
const seen = new Set();
function visitDecl(decl, via) {
  const walk = (n) => {
    if (ts.isBlock(n) && n.parent && (ts.isFunctionLike(n.parent))) return;
    if (n.parent && ts.isArrowFunction(n.parent) && n === n.parent.body) return;
    if (ts.isSatisfiesExpression(n)) return walk(n.expression);
    if (ts.isTypeQueryNode(n)) {
      const target = resolve(checker.getSymbolAtLocation(n.exprName));
      const decl = target?.declarations?.[0];
      if (decl && isOurs(decl) && !exported.has(target)) {
        const init = ts.isVariableDeclaration(decl) ? decl.initializer : undefined;
        const fnLike = ts.isFunctionDeclaration(decl) || (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)));
        const objOfFns = init && ts.isObjectLiteralExpression(init) && init.properties.every((p) => ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer)));
        if (fnLike || objOfFns) {
          if (!seen.has(target)) {
            seen.add(target);
            if (objOfFns) for (const p of init.properties) { const f = resolve(ts.isShorthandPropertyAssignment(p) ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(p.initializer)); for (const d of f?.declarations ?? []) if (isOurs(d)) visitDecl(d, via + " > " + target.name + "." + f.name); }
            else visitDecl(decl, via + " > typeof " + target.name);
          }
          return;
        }
      }
    }
    if (ts.isTypeReferenceNode(n) || ts.isExpressionWithTypeArguments(n) || ts.isTypeQueryNode(n)) {
      const id = ts.isTypeReferenceNode(n) ? n.typeName : ts.isTypeQueryNode(n) ? n.exprName : n.expression;
      const sym = resolve(checker.getSymbolAtLocation(id));
      if (sym && sym.declarations?.length && sym.declarations.some(isOurs)) {
        const isType = sym.flags & TYPE_DECL;
        const isValue = ts.isTypeQueryNode(n) && sym.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.Function);
        if ((isType || isValue) && !exported.has(sym) && !(sym.flags & ts.SymbolFlags.TypeParameter)) {
          const key = sym.name + " @ " + path.relative(root, sym.declarations[0].getSourceFile().fileName).replace(/\\/g, "/");
          if (!leaks.has(key)) leaks.set(key, new Set());
          leaks.get(key).add(via);
          if (!seen.has(sym)) {
            seen.add(sym);
            for (const d of sym.declarations) visitDecl(d, via + " > " + sym.name);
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
for (const r of roots) {
  if (!r.sym.declarations) continue;
  for (const d of r.sym.declarations) if (isOurs(d)) visitDecl(d, r.barrel + ":" + r.name);
}
const out = [...leaks].sort();
// Inferred pass: unannotated exported consts and functions without a return type.
const inferred = new Map();
function visitType(t, via, depth, seenT) {
  if (!t || depth > 6 || seenT.has(t)) return;
  seenT.add(t);
  for (const s of [t.aliasSymbol, t.symbol]) {
    const r = resolve(s);
    if (r && r.flags & TYPE_DECL && r.declarations?.some(isOurs) && !exported.has(r)) {
      const key = r.name + " @ " + path.relative(root, r.declarations[0].getSourceFile().fileName).replace(/\\/g, "/");
      if (!leaks.has(key)) { if (!inferred.has(key)) inferred.set(key, via); }
    }
  }
  if (t.isUnionOrIntersection()) for (const u of t.types) visitType(u, via, depth + 1, seenT);
  for (const a of t.aliasTypeArguments ?? []) visitType(a, via, depth + 1, seenT);
  if (t.flags & ts.TypeFlags.Object) {
    for (const a of checker.getTypeArguments?.(t) ?? []) visitType(a, via, depth + 1, seenT);
    for (const p of checker.getPropertiesOfType(t).slice(0, 80)) { const d = p.valueDeclaration ?? p.declarations?.[0]; if (d) visitType(checker.getTypeOfSymbolAtLocation(p, d), via + "." + p.name, depth + 1, seenT); }
    for (const sig of [...t.getCallSignatures(), ...t.getConstructSignatures()]) {
      visitType(sig.getReturnType(), via + "()", depth + 1, seenT);
      for (const p of sig.getParameters()) { const d = p.valueDeclaration; if (d) visitType(checker.getTypeOfSymbolAtLocation(p, d), via + "(" + p.name + ")", depth + 1, seenT); }
    }
  }
}
for (const r of roots) {
  const d = r.sym.valueDeclaration;
  if (!d || !isOurs(d)) continue;
  const unannotated = (ts.isVariableDeclaration(d) && !d.type) || (ts.isFunctionDeclaration(d) && !d.type);
  if (unannotated) visitType(checker.getTypeOfSymbol(r.sym), r.barrel + ":" + r.name, 0, new Set());
}
for (const [key, via] of inferred) out.push([key, new Set(["inferred: " + via])]);
for (const [key, via] of out) console.error(`barrel reach: ${key} <- ${[...via].slice(0, 2).join(" | ")}`);
if (out.length) process.exit(1);
console.log("verify-barrel-reach: ok");
