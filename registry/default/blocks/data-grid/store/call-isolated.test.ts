import { afterEach, describe, expect, it, vi } from "vitest";
import { callIsolated } from "./write-ack";

afterEach(() => vi.unstubAllGlobals());

describe("callIsolated", () => {
  it("returns the value of the callback", () => {
    expect(callIsolated("x threw:", () => 42)).toBe(42);
  });

  it("returns undefined for a throw and reports it once", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("boom");
    expect(
      callIsolated("x threw:", () => {
        throw boom;
      }),
    ).toBeUndefined();
    expect(reportError.mock.calls).toEqual([[boom]]);
  });

  it("returns a promise of the value, which resolves undefined on a rejection reported once", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const boom = new Error("boom");
    await expect(callIsolated("x threw:", () => Promise.resolve("ok"))).resolves.toBe("ok");
    const failed = callIsolated("x threw:", () => Promise.reject(boom));
    void failed?.then((value) => value);
    await expect(failed).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve));
    process.off("unhandledRejection", unhandled);
    expect(reportError.mock.calls).toEqual([[boom]]);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
