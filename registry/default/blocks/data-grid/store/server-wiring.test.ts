import { afterEach, describe, expect, it, vi } from "vitest";
import { applyServerWiring, registerServerWiring } from "./server-wiring";

afterEach(() => vi.restoreAllMocks());

describe("applyServerWiring", () => {
  it("warns once in development when a hook's handler arrives with data the hook did not return", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hookData = [{ id: "a" }];
    const onDataChange = () => {};
    registerServerWiring(hookData, { props: { onDataChange }, wrapSave: (save) => save });

    const derived = { data: hookData.filter(() => true), onDataChange };
    expect(applyServerWiring(derived)).toBe(derived);
    applyServerWiring(derived);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("not the array that the spread hook returned");
  });

  it("stays silent for the hook's own data and for a handler of your own", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hookData = [{ id: "a" }];
    const onDataChange = () => {};
    registerServerWiring(hookData, { props: { onDataChange }, wrapSave: (save) => save });

    applyServerWiring({ data: hookData, onDataChange });
    applyServerWiring({ data: [{ id: "b" }], onDataChange: () => {} });
    expect(warn).not.toHaveBeenCalled();
  });
});
