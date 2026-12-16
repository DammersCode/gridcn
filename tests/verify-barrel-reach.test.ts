import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

// A cold Node process loads TypeScript; under full-suite load that takes far longer than the default timeout.
const SPAWN_TIMEOUT = 180_000;
const script = resolve("scripts/verify-barrel-reach.mjs");
const roots: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "barrel-reach-"));
  roots.push(root);
  const all: Record<string, string> = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", target: "es2022", skipLibCheck: true, types: [] } }),
    "registry.json": JSON.stringify({ items: [] }),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

async function run(cwd: string): Promise<{ code: number; stderr: string }> {
  try {
    await promisify(execFile)(process.execPath, [script], { cwd });
    return { code: 0, stderr: "" };
  } catch (error) {
    const { code, stderr } = error as { code: number; stderr: string };
    return { code, stderr };
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const blocks = "registry/default/blocks/leak";

describe("verify-barrel-reach", () => {
  it(
    "fails on a type no barrel exports, a public reach into an SDK-only type, and an inferred return behind typeof",
    async () => {
      const root = fixture({
        [`${blocks}/internal.ts`]: [
          "export type Hidden = { a: number };",
          "export interface Made { b: number }",
          "export function make() { const made: Made = { b: 1 }; return made; }",
          "export const ops = { make };",
        ].join("\n"),
        [`${blocks}/leak.ts`]: ['import type { Hidden } from "./internal";', 'import type { SdkOnly } from "./leak-sdk";', "export type Shown = { inner: Hidden; sdk: SdkOnly };"].join("\n"),
        [`${blocks}/leak-sdk.ts`]: ['import { ops } from "./internal";', "export type SdkOnly = { c: number };", "export type Ops = typeof ops;"].join("\n"),
      });
      const { code, stderr } = await run(root);
      expect(code).toBe(1);
      expect(stderr).toContain("Hidden @");
      expect(stderr).toContain("SdkOnly @");
      expect(stderr).toContain("Made @");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "fails instead of passing when it finds no barrel",
    async () => {
      const { code, stderr } = await run(fixture({ "registry/default/blocks/empty/readme.md": "" }));
      expect(code).toBe(1);
      expect(stderr).toContain("no barrel found");
    },
    SPAWN_TIMEOUT,
  );
});
