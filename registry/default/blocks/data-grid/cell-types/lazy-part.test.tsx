import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { lazyPart } from "./lazy-part";

describe("lazyPart", () => {
  it("reports a failed load, returns false, and loads again on the next use", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.fn().mockRejectedValueOnce(new Error("chunk failed")).mockResolvedValueOnce({ default: "part" });
    const usePart = lazyPart(load, "the part failed to load:");

    const first = renderHook(usePart);
    expect(first.result.current).toBeNull();
    await act(async () => {});
    expect(first.result.current).toBe(false);
    expect(consoleError).toHaveBeenCalledTimes(1);

    const second = renderHook(usePart);
    await act(async () => {});
    expect(second.result.current).toBe("part");
    expect(renderHook(usePart).result.current).toBe("part");
    expect(load).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it("preload starts one load in idle time, so the first use returns the part at once", async () => {
    const load = vi.fn().mockResolvedValue({ default: "part" });
    const usePart = lazyPart(load, "the part failed to load:");

    usePart.preload();
    usePart.preload();
    expect(load).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(renderHook(usePart).result.current).toBe("part");
    expect(load).toHaveBeenCalledTimes(1);
  });
});
