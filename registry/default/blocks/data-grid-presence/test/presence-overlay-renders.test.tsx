import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { renderPresenceOverlay } from "../presence-overlay";

afterEach(cleanup);

const user = (id: string, y: number, color = "red") => ({ id, color, label: id, range: { x: 1, y, width: 2, height: 1 } });

it("re-renders only the highlight that changed when every user resolves to a new rect", () => {
  const rowTracks = vi.fn((rect: { y: number }) => [{ gridRowStart: rect.y + 1, gridRowEnd: rect.y + 2 }]);
  const ctx = { rowTracks, clampRowStart: 0, clampRowEnd: 20, colCount: 5, colOffset: 1, pinTrack: undefined, clampRectToWindow: <T,>(rect: T) => rect, splitRectByPinZones: () => [] } as unknown as OverlayPluginCtx;
  const drawnRows = () => rowTracks.mock.calls.map(([rect]) => rect.y);
  const overlay = (...users: ReturnType<typeof user>[]) => <div>{renderPresenceOverlay(users, ctx)}</div>;

  const view = render(overlay(user("a", 2), user("b", 5)));
  rowTracks.mockClear();
  view.rerender(overlay(user("a", 3), user("b", 5)));
  expect([...new Set(drawnRows())]).toEqual([3]);
  expect(view.container.querySelectorAll("[data-grid-presence-overlay]")[0]).toHaveProperty("style.gridRowStart", "4");

  rowTracks.mockClear();
  view.rerender(overlay(user("a", 3), user("b", 5, "blue")));
  expect([...new Set(drawnRows())]).toEqual([5]);
});
