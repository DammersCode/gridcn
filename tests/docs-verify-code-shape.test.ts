import { describe, expect, it, vi } from "vitest";
import { runCode, type Run } from "./docs-verify-support";

vi.setConfig({ testTimeout: 60_000 });

describe("verify-docs-code, server sample shapes", () => {
  it("counts a block with a shape problem and a compile error once, and a pending entry covers both", () => {
    const files = ["tests/fixtures/docs-verify/code-shape.mdx"];
    const open = runCode({ files, pendingText: "" }) as Run & { failing: number; pending: number };
    expect(open.failures.filter((f) => f.includes("renders no pager"))).toHaveLength(2);
    expect(open.failures.some((f) => f.includes("TS2322"))).toBe(true);
    expect(open.failing).toBe(2);
    const page = files[0];
    const parked = runCode({ files, pendingText: `${page}#1 fix-pending WP-1\n${page}#2 fix-pending WP-1\n` }) as Run & { failing: number; pending: number };
    expect(parked.failures).toEqual([]);
    expect(parked.pending).toBe(2);
    expect(parked.failing).toBe(0);
  }, 180_000);
});
