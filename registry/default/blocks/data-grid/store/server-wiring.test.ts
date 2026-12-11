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

  it.each([
    ["onGroupByChange", "groupBy", ["region"]],
    ["onPivotChange", "pivot", { columnIds: ["year"] }],
    ["onExpandedChange", "expanded", { mode: "rule", ids: [] }],
  ])("runs the hook's %s and then a %s handler placed after the spread", (key, state, value) => {
    const calls: string[] = [];
    const hookData = [{ id: "a" }];
    const own = { data: hookData, [state]: value, [key]: () => calls.push("hook") };
    registerServerWiring(hookData, { props: own, wrapSave: (save) => save });

    const wired: Record<string, unknown> = applyServerWiring({ ...own, [key]: () => calls.push("app") });
    const handler = wired[key];
    if (typeof handler === "function") handler(value);
    expect(calls).toEqual(["hook", "app"]);
  });
});
