import { afterEach, describe, expect, it, vi } from "vitest";
import { trackPosition } from "./find-replace-panel";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("trackPosition", () => {
  it("sets the position once while scroll ticks leave it unchanged", () => {
    document.body.innerHTML = '<div data-grid-instance="g1"></div>';
    const setPosition = vi.fn();
    const stop = trackPosition("g1", setPosition);
    for (let i = 0; i < 200; i++) window.dispatchEvent(new Event("scroll"));
    stop();
    expect(setPosition).toHaveBeenCalledTimes(1);
  });
});
