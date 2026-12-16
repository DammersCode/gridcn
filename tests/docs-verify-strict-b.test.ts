import { describe, expect, it, vi } from "vitest";
import { runCode } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, pending list", () => {
  const files = ["tests/fixtures/docs-verify/code-strict.mdx"];
  const page = "tests/fixtures/docs-verify/code-strict.mdx";

  it("fails a stale pending entry for a sample that compiles or is gone", () => {
    const text = `${page}#2 fix-pending WP-11\n${page}#3 fix-pending WP-11\n${page}#4 fix-pending WP-12\n${page}#9 fix-pending WP-12\n`;
    expect(runCode({ files, pendingText: text }).failures.filter((f: string) => f.includes("stale pending"))).toEqual([expect.stringContaining("#4"), expect.stringContaining("#9")]);
  }, 180_000);

  it("rejects a pending line without the fix-pending reason", () => {
    expect(runCode({ files, pendingText: `${page}#2 later\n` }).failures[0]).toContain("docs-code-pending.txt:1");
  }, 180_000);
});
