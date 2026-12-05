import { describe, expect, it, vi } from "vitest";
import { runCode } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, page rules", () => {
  it("fails undefined names in the first sample only, and a page with too many fragments", () => {
    const rel = "tests/fixtures/docs-verify/first-sample.mdx";
    const result = runCode({ files: [rel] });
    expect(result.failures.filter((f) => f.includes("TS2304"))).toHaveLength(1);
    expect(result.failures.join("\n")).toContain("are fragments; the limit is 20%");
  }, 180_000);
});
