import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePluginOptions, type PluginOptionsStore } from "./data-grid-sdk";

type Options = { label: string };

afterEach(cleanup);

describe("usePluginOptions", () => {
  it("notifies no listener when the host renders again with equal options, and one when they change", () => {
    const seen: { store?: PluginOptionsStore<Options> } = {};
    function Host({ label }: Options) {
      seen.store = usePluginOptions({ label });
      return null;
    }
    const view = render(<Host label="a" />);
    const listener = vi.fn();
    seen.store!.subscribe(listener);

    view.rerender(<Host label="a" />);
    expect(listener).not.toHaveBeenCalled();

    view.rerender(<Host label="b" />);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(seen.store!.getState().label).toBe("b");
  });
});
