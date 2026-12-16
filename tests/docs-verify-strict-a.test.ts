import { describe, expect, it, vi } from "vitest";
import { runCode } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, strict compile", () => {
  const files = ["tests/fixtures/docs-verify/code-strict.mdx"];
  const page = "tests/fixtures/docs-verify/code-strict.mdx";

  it("fails an implicit any and a free name, and passes the shared names", () => {
    const failures = runCode({ files, pendingText: "" }).failures;
    expect(failures).toEqual([expect.stringMatching(/code-strict\.mdx:\d+: TS7006 Parameter 'user' implicitly has an 'any' type/), expect.stringMatching(/code-strict\.mdx:\d+: TS2304 Cannot find name 'queryOrders'/)]);
  }, 180_000);

  it("keeps a pending sample green, counts it, and still fails a new one", () => {
    const result = runCode({ files, pendingText: `# comment\n${page}#2 fix-pending WP-11\n` });
    expect(result.failures).toEqual([expect.stringContaining("queryOrders")]);
    expect(result.pending).toBe(1);
  }, 180_000);
});
