import { describe, expect, it, vi } from "vitest";
import { runCode } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, fragments", () => {
  it("accepts a needs marker only for a package the block imports and the repo lacks, and still compiles @/ imports", () => {
    const result = runCode({ files: ["tests/fixtures/docs-verify/needs.mdx"] });
    const text = result.failures.join("\n");
    expect(text).toContain("the block does not import left-pad-missing");
    expect(text).toContain("react is installed; remove the needs marker");
    expect(text).toContain("TS2307");
    expect(text).not.toContain("not-installed-pkg is");
  }, 180_000);
});
