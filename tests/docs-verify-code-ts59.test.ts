import { describe, expect, it, vi } from "vitest";
import { runCode, tscCompilers } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, TypeScript 5.9", () => {
  const files = ["tests/fixtures/docs-verify/code.mdx"];

  it("detects a seeded error under TypeScript 5.9 alone", () => {
    const compilers = tscCompilers(process.cwd()).filter((c) => c.includes("typescript@5.9"));
    expect(compilers).toHaveLength(1);
    expect(runCode({ files, compilers }).failures.join("\n")).toContain("TS2322");
  }, 180_000);
});
