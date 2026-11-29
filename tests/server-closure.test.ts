import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { serverClosure } from "../scripts/server-closure.mjs";

function closure(files: Record<string, string>, options?: { clientBoundary?: boolean }) {
  const root = mkdtempSync(join(tmpdir(), "server-closure-"));
  mkdirSync(join(root, "src"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, "src", name), text);
  return serverClosure(root, join(root, "src", "entry.ts"), options);
}

describe("serverClosure with clientBoundary", () => {
  const barrel = {
    "entry.ts": 'export { useRows } from "./use-rows";\nexport { parse } from "./parse";',
    "use-rows.ts": '"use client";\nimport { useState } from "react";\nexport const useRows = () => useState(0);',
  };

  it("stops at a use client file below the entry, as a bundler does", () => {
    expect(closure({ ...barrel, "parse.ts": "export const parse = (x: unknown) => x;" }, { clientBoundary: true }).errors).toEqual([]);
  });

  it("fails a plain module next to the boundary that imports client code", () => {
    const result = closure({ ...barrel, "parse.ts": 'import { sdk } from "./sdk";\nexport const parse = sdk;', "sdk.ts": 'import { createContext } from "react";\nexport const sdk = createContext(0);' }, { clientBoundary: true });
    expect(result.errors).toEqual(["src/sdk.ts: imports react"]);
  });

  it("still fails a directive in the entry", () => {
    expect(closure({ "entry.ts": '"use client";\nexport const a = 1;' }, { clientBoundary: true }).errors).toHaveLength(1);
  });
});

describe("serverClosure", () => {
  it("passes a closure of plain modules", () => {
    const result = closure({ "entry.ts": 'export { a } from "./a";', "a.ts": "export const a = 1;" });
    expect(result.errors).toEqual([]);
    expect(result.files).toEqual(["src/entry.ts", "src/a.ts"]);
  });

  it("fails a directive in the entry", () => {
    expect(closure({ "entry.ts": '"use client";\nexport const a = 1;' }).errors).toEqual(['src/entry.ts: has a "use client" or "use server" directive']);
  });

  it("fails a transitive use client file", () => {
    const result = closure({ "entry.ts": 'export { a } from "./a";', "a.ts": 'export { b as a } from "./b";', "b.ts": "'use client';\nexport const b = 1;" });
    expect(result.errors).toEqual(['src/b.ts: has a "use client" or "use server" directive']);
  });

  it.each(["react", "react/jsx-runtime", "zustand", "@base-ui/react/popover", "@/lib/utils", "@/components/ui/button"])("fails an import of %s", (spec) => {
    expect(closure({ "entry.ts": `import { x } from "${spec}";\nexport const a = x;` }).errors).toEqual([`src/entry.ts: imports ${spec}`]);
  });

  it("follows an inline type import, which verbatimModuleSyntax keeps", () => {
    const result = closure({ "entry.ts": 'import { type B } from "./b";\nexport type A = B;', "b.ts": '"use client";\nexport type B = 1;' });
    expect(result.errors).toHaveLength(1);
  });

  it("skips import type and export type", () => {
    const result = closure({ "entry.ts": 'import type { B } from "./b";\nexport type { C } from "./b";\nexport type A = B;', "b.ts": '"use client";\nexport type B = 1;\nexport type C = 2;' });
    expect(result.errors).toEqual([]);
  });

  it("reports module-level caches and collators, but not upper-case constants", () => {
    const result = closure({ "entry.ts": "const cache = new WeakMap();\nconst collator = new Intl.Collator();\nlet count = 0;\nconst KINDS = new Set([1]);\nexport const a = () => { const local = new Map(); return local; };" });
    expect(result.state).toEqual(["src/entry.ts: const cache = new WeakMap", "src/entry.ts: const collator = new Intl.Collator", "src/entry.ts: let count"]);
  });
});
