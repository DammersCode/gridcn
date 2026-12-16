import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useDataGridFill } from "../use-data-grid-fill";

const ctxOf = (width: number, height: number, readOnly = false) =>
  ({ readOnly, api: { store: { getState: () => ({ selection: { current: { range: { x: 0, y: 0, width, height } } } }) } } }) as never;

describe("fill commands", () => {
  it("leave Ctrl/Cmd+D and Ctrl/Cmd+R to the browser while enableFill is false", () => {
    const { result, rerender } = renderHook(({ enableFill }) => useDataGridFill({ enableFill }), { initialProps: { enableFill: false } });
    const { fillDown, fillRight } = result.current.plugin.commands!;
    expect(fillDown!.when!(ctxOf(2, 2))).toBe(false);
    expect(fillRight!.when!(ctxOf(2, 2))).toBe(false);
    rerender({ enableFill: true });
    expect(fillDown!.when!(ctxOf(2, 2))).toBe(true);
  });

  it("leave the key to the browser when nothing would fill, and keep it with a read-only grid", () => {
    const { result } = renderHook(() => useDataGridFill());
    const { fillDown, fillRight } = result.current.plugin.commands!;
    expect(fillDown!.when!(ctxOf(3, 1))).toBe(false);
    expect(fillDown!.when!(ctxOf(1, 3))).toBe(true);
    expect(fillRight!.when!(ctxOf(1, 3))).toBe(false);
    expect(fillRight!.when!(ctxOf(3, 1))).toBe(true);
    expect(fillDown!.when!(ctxOf(1, 1, true))).toBe(true);
    expect(fillRight!.when!(ctxOf(1, 1, true))).toBe(true);
  });
});
