import { expect } from "vitest";
import { GRID_ATTR } from "../data-attributes";

/** The drop lines on screen. */
export function dropLines(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[${GRID_ATTR.dropIndicator}]`)];
}

/** The computed look of the one drop line on screen; equal looks on two surfaces mean the same line. */
export function dropLineLook(): { thickness: number; color: string; radius: string; ring: string; animation: string } {
  const lines = dropLines();
  if (lines.length !== 1) throw new Error(`expected one drop line, found ${lines.length}`);
  const line = lines[0]!;
  const style = getComputedStyle(line);
  const rect = line.getBoundingClientRect();
  return { thickness: Math.round(Math.min(rect.width, rect.height)), color: style.backgroundColor, radius: style.borderTopLeftRadius, ring: style.boxShadow, animation: style.animationName };
}

/** The computed value of `property` on a probe element with `className`, so a test compares against the theme token. */
export function tokenValue(className: string, property: "backgroundColor" | "color"): string {
  const probe = document.body.appendChild(document.createElement("div"));
  probe.className = className;
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

/** Asserts that `line` and its 1px ring lie inside the client box of `scroller`, and that the scroller does not overflow. */
export function expectLineInScroller(line: HTMLElement, scroller: HTMLElement): void {
  const box = scroller.getBoundingClientRect();
  const top = box.top + scroller.clientTop;
  const left = box.left + scroller.clientLeft;
  const rect = line.getBoundingClientRect();
  expect(rect.top - 1).toBeGreaterThanOrEqual(top - 0.5);
  expect(rect.bottom + 1).toBeLessThanOrEqual(top + scroller.clientHeight + 0.5);
  expect(rect.left).toBeGreaterThanOrEqual(left - 0.5);
  expect(rect.right).toBeLessThanOrEqual(left + scroller.clientWidth + 0.5);
  expect(scroller.scrollHeight).toBeLessThanOrEqual(scroller.clientHeight);
}
