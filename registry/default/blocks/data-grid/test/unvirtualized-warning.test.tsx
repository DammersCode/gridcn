import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useUnvirtualizedWarning } from "../root-dev-warnings";

afterEach(() => vi.restoreAllMocks());

const warningsFor = (enableVirtualization: boolean, rowCount: number) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { rerender } = renderHook(() => useUnvirtualizedWarning(enableVirtualization, rowCount));
  rerender();
  return warn.mock.calls.filter(([message]) => String(message).includes("enableVirtualization")).length;
};

it("warns once in development when a grid without virtualization holds more than 1,000 rows", () => {
  expect(warningsFor(false, 1001)).toBe(1);
});

it("stays quiet at 1,000 rows and with virtualization on", () => {
  expect(warningsFor(false, 1000)).toBe(0);
  expect(warningsFor(true, 50_000)).toBe(0);
});
