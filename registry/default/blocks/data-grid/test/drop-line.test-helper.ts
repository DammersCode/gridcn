import { GRID_ATTR } from "../data-attributes";

/** The drop lines on screen. */
export function dropLines(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[${GRID_ATTR.dropIndicator}]`)];
}

/** The computed look of the one drop line on screen; equal looks on two surfaces mean the same line. Opacity is left out: it fades in. */
export function dropLineLook(): { thickness: number; color: string; radius: string; ring: string } {
  const lines = dropLines();
  if (lines.length !== 1) throw new Error(`expected one drop line, found ${lines.length}`);
  const line = lines[0]!;
  const style = getComputedStyle(line);
  const rect = line.getBoundingClientRect();
  return { thickness: Math.round(Math.min(rect.width, rect.height)), color: style.backgroundColor, radius: style.borderTopLeftRadius, ring: style.boxShadow };
}

/** The computed value of `property` on a probe element with `className`, so a test compares against the theme token. */
export function tokenValue(className: string, property: "backgroundColor" | "color"): string {
  const probe = document.body.appendChild(document.createElement("div"));
  probe.className = className;
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}
