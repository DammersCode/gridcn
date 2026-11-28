import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "gridcn-oxlint-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function fix(source: string): string {
  const config = join(dir, "oxlintrc.json");
  const file = join(dir, "probe.ts");
  writeFileSync(config, JSON.stringify({ jsPlugins: [resolve("scripts/oxlint-plugin-gridcn.mjs")], categories: { correctness: "off" }, rules: { "gridcn/optional-undefined": "error" } }));
  writeFileSync(file, source);
  try {
    execFileSync(process.execPath, [resolve("node_modules/oxlint/bin/oxlint"), "-c", config, "--fix", file], { stdio: "pipe" });
  } catch {
    // oxlint exits 1 while a finding remains; the file content is what the test reads.
  }
  return readFileSync(file, "utf8");
}

describe("gridcn/optional-undefined", () => {
  it("adds undefined to optional properties, fields, and parameter properties, and wraps function types", () => {
    const out = fix(
      "type A = 1;\ntype B = 2;\nexport type P = { a?: string; b?: () => (A | B); c?: new () => A; d?: A extends 1 ? A : B };\nexport class C { e?: A; constructor(public f?: B) {} }\n",
    );
    expect(out).toContain("a?: string | undefined;");
    expect(out).toContain("b?: (() => (A | B)) | undefined;");
    expect(out).toContain("c?: (new () => A) | undefined;");
    expect(out).toContain("d?: (A extends 1 ? A : B) | undefined");
    expect(out).toContain("e?: A | undefined;");
    expect(out).toContain("public f?: B | undefined");
  });

  it("leaves types that hold undefined, optional methods, and plain optional parameters alone", () => {
    const source = "export type P = { a?: string | undefined; b?: unknown; c?: any; d?(x: string): void };\nexport function f(x?: string) { return x; }\n";
    expect(fix(source)).toBe(source);
  });
});
