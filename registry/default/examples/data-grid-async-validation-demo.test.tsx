import { describe, expect, it, vi } from "vitest";
import { skuSchema } from "./data-grid-async-validation-demo";

describe("async validation demo", () => {
  it("rejects a taken SKU and accepts a free one after the fake latency", async () => {
    vi.useFakeTimers();
    try {
      const taken = skuSchema["~standard"].validate("SKU-001");
      const free = skuSchema["~standard"].validate(" SKU-201 ");
      await vi.advanceTimersByTimeAsync(800);
      await expect(taken).resolves.toEqual({ issues: [{ message: "Already in use" }] });
      await expect(free).resolves.toEqual({ value: "SKU-201" });
    } finally {
      vi.useRealTimers();
    }
  });
});
