import { describe, expect, it, vi } from "vitest";
import { runCode, runCodeBothCompilers } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, blocks", () => {
  const files = ["tests/fixtures/docs-verify/code.mdx"];

  it("compiles good blocks, reports bad ones, and checks the imports of fragments", () => {
    const result = runCodeBothCompilers({ files });
    expect(result.checked).toBe(5);
    expect(result.fragments).toBe(2);
    expect(result.failures.map((f: string) => f.replace(/^.*?: /, ""))).toEqual(
      expect.arrayContaining([expect.stringContaining("TS2322"), expect.stringContaining("fragment needs a reason"), expect.stringContaining("useDataGridNoSuchHook is not exported"), expect.stringContaining("TS1108")]),
    );
    expect(result.failures.join("\n")).not.toContain("code.mdx:8");
  }, 180_000);

  it("compiles a needs block in full with the missing package as an untyped module", () => {
    const failures = runCode({ files: ["tests/fixtures/docs-verify/code-needs.mdx"] }).failures;
    expect(failures).toEqual([expect.stringMatching(/code-needs\.mdx:\d+: TS2304 Cannot find name 'helperThatDoesNotExist'/)]);
  }, 180_000);
});
