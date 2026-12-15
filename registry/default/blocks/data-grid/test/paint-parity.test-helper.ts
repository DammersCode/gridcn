import { onTestFinished } from "vitest";
import { page } from "vitest/browser";

/** Widens the viewport for this test, so no grid runs off screen and no click scrolls the page sideways. */
export async function widenViewport(): Promise<void> {
  await page.viewport(1280, 800);
  onTestFinished(() => page.viewport(414, 896));
}

export type PaintState ={ name: string; apply: () => Promise<void> | void };

export type PaintMismatch = { state: string; rowIndex: number; element: string; own: string; expected: string };

/** A painting element the helper could not sample, so it checked nothing there. */
export type PaintSkip = { state: string; rowIndex: number; element: string; reason: string };

/** How many painting elements one state checked, and which it skipped. */
export type PaintCoverage = { state: string; checked: number; skipped: PaintSkip[] };

export type PaintParityOptions = {
  /** Elements that paint their own background on purpose; their subtrees are skipped. */
  allow?: string;
  /** Largest per-channel difference (0-255) that still counts as equal. */
  epsilon?: number;
};

// Controls and badges paint their own surface on purpose.
export const DEFAULT_ALLOW = 'button, input, textarea, select, [data-slot], [role="checkbox"], [role="switch"], [role="slider"], [role="progressbar"], [role="option"], [role="menuitem"]';

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const marker = [...el.attributes].find((attr) => attr.name.startsWith("data-grid-") || attr.name === "role" || attr.name === "data-slot");
  return marker ? `${tag}[${marker.name}${marker.value ? `="${marker.value}"` : ""}]` : tag;
}

function compositeStack(ctx: CanvasRenderingContext2D, layers: readonly string[]): number[] {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 1, 1);
  for (const color of layers) {
    // An unparsed colour leaves fillStyle unchanged, which would composite the previous layer again.
    ctx.fillStyle = "#010203";
    ctx.fillStyle = color;
    if (ctx.fillStyle === "#010203" && color !== "#010203") throw new Error(`paint parity: canvas cannot parse colour ${color}`);
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, a!];
}

function paintsBackground(style: CSSStyleDeclaration): boolean {
  const color = style.backgroundColor;
  const transparentColor = color === "rgba(0, 0, 0, 0)" || color === "transparent" || /\/\s*0(\.0+)?\s*\)$/.test(color);
  return !transparentColor || style.backgroundImage !== "none";
}

export type ViewportPoint = { x: number; y: number };

const centreOf = (el: Element): ViewportPoint => {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
};

/** The colour a viewer sees at the centre of `el` (or at a viewport point), with every overlay composited, as 0-255 channels. */
export function visibleColorAt(target: Element | ViewportPoint): number[] {
  const { x, y } = target instanceof Element ? centreOf(target) : target;
  // off screen, elementsFromPoint is empty and reads as white, so two off-screen targets would match
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) throw new Error(`visibleColorAt: (${x}, ${y}) lies outside the ${innerWidth}x${innerHeight} viewport`);
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const guard = document.createElement("style");
  guard.textContent = "* { pointer-events: auto !important; }";
  document.head.append(guard);
  try {
    const stack = document.elementsFromPoint(x, y).reverse();
    return compositeStack(ctx, stack.map((layer) => getComputedStyle(layer).backgroundColor));
  } finally {
    guard.remove();
  }
}

/** True when two elements (at their centres) or points show the same colour, within `epsilon` per channel. */
export function seeSameColor(a: Element | ViewportPoint, b: Element | ViewportPoint, epsilon = 3): boolean {
  const left = visibleColorAt(a);
  return visibleColorAt(b).every((channel, i) => Math.abs(channel - left[i]!) <= epsilon);
}

type Rect = { left: number; top: number; right: number; bottom: number };

/** The part of `el` that the viewport and every overflow-clipping ancestor leave on screen, or null when none is left. */
function visibleRect(el: Element): Rect | null {
  const rect = el.getBoundingClientRect();
  let [left, top, right, bottom] = [Math.max(rect.left, 0), Math.max(rect.top, 0), Math.min(rect.right, innerWidth), Math.min(rect.bottom, innerHeight)];
  for (let clip = el.parentElement; clip; clip = clip.parentElement) {
    const style = getComputedStyle(clip);
    const box = clip.getBoundingClientRect();
    // clientLeft/clientWidth give the padding box, which leaves the scrollbars out
    if (style.overflowX !== "visible") [left, right] = [Math.max(left, box.left + clip.clientLeft), Math.min(right, box.left + clip.clientLeft + clip.clientWidth)];
    if (style.overflowY !== "visible") [top, bottom] = [Math.max(top, box.top + clip.clientTop), Math.min(bottom, box.top + clip.clientTop + clip.clientHeight)];
  }
  return right - left >= 1 && bottom - top >= 1 ? { left, top, right, bottom } : null;
}

/** The centre of `rect`, then a point 4px inside each corner. */
function samplePoints({ left, top, right, bottom }: Rect): ViewportPoint[] {
  const [dx, dy] = [Math.min(4, (right - left) / 2), Math.min(4, (bottom - top) / 2)];
  return [
    { x: (left + right) / 2, y: (top + bottom) / 2 },
    { x: left + dx, y: top + dy },
    { x: right - dx, y: top + dy },
    { x: left + dx, y: bottom - dy },
    { x: right - dx, y: bottom - dy },
  ];
}

const differ = (a: readonly number[], b: readonly number[], epsilon: number) => a.some((channel, i) => Math.abs(channel - b[i]!) > epsilon);

/** True when a probe colour in place of `target`'s background would show at this hit-test stack, so no opaque layer covers it there. */
function showsThrough(ctx: CanvasRenderingContext2D, stack: readonly Element[], target: Element, epsilon: number): boolean {
  const probe = compositeStack(ctx, stack.map((el) => (el === target ? "rgb(255, 0, 255)" : getComputedStyle(el).backgroundColor)));
  const without = compositeStack(ctx, stack.filter((el) => el !== target).map((el) => getComputedStyle(el).backgroundColor));
  return differ(probe, without, epsilon);
}

/**
 * The colour 4px inside the left edge of `rect`, at mid-height (beside a marker's checkbox or number, before a cell's content),
 * with one selection overlay at most: a marker shows the union of the checked row and the range, where a cell in both stacks two tints.
 */
function unionTintBeside(ctx: CanvasRenderingContext2D, rect: Rect): number[] {
  const stack = document.elementsFromPoint(rect.left + 4, (rect.top + rect.bottom) / 2).reverse();
  const overlays = stack.filter((el) => el.hasAttribute("data-grid-selection-overlay") && paintsBackground(getComputedStyle(el)));
  return compositeStack(ctx, stack.filter((el) => !overlays.slice(1).includes(el)).map((el) => getComputedStyle(el).backgroundColor));
}

/**
 * Lists every element inside the rows of `grid` whose own background changes the colour a viewer sees where it shows on screen.
 * It composites the hit-test stack at that point with and without the element, so overlays above or below it count.
 * A selected marker paints the selection tint itself, so it must show the colour of a selected cell in its row.
 * Painting elements with no point where they show, and selected markers with nothing to pair, land in `skipped`.
 */
export function collectPaintMismatches(grid: HTMLElement, stateName: string, options: PaintParityOptions = {}): { mismatches: PaintMismatch[]; coverage: PaintCoverage } {
  const allow = options.allow ?? DEFAULT_ALLOW;
  const epsilon = options.epsilon ?? 3;
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const guard = document.createElement("style");
  guard.textContent = "* { pointer-events: auto !important; }";
  document.head.append(guard);
  const mismatches: PaintMismatch[] = [];
  const coverage: PaintCoverage = { state: stateName, checked: 0, skipped: [] };
  try {
    const rows = [...grid.querySelectorAll<HTMLElement>('[role="row"]')].filter((row) => row.querySelector('[role="columnheader"]') === null);
    if (rows.length === 0) throw new Error(`collectPaintMismatches: [${stateName}] the grid has no body rows`);
    rows.forEach((row, rowIndex) => {
      for (const target of row.querySelectorAll<HTMLElement>("*")) {
        const allowedAncestor = target.closest(allow);
        if ((allowedAncestor !== null && row.contains(allowedAncestor)) || !paintsBackground(getComputedStyle(target))) continue;
        const skip = (reason: string) => coverage.skipped.push({ state: stateName, rowIndex, element: describeElement(target), reason });
        const rect = visibleRect(target);
        if (rect === null) {
          skip("outside the view");
          continue;
        }
        const stack = samplePoints(rect)
          .map((point) => document.elementsFromPoint(point.x, point.y).reverse())
          .find((layers) => layers.includes(target) && showsThrough(ctx, layers, target, epsilon));
        if (stack === undefined) {
          skip("covered at its centre and every corner");
          continue;
        }
        coverage.checked++;
        const colors = (skip?: Element) => stack.filter((el) => el !== skip).map((el) => getComputedStyle(el).backgroundColor);
        const withTarget = compositeStack(ctx, colors());
        const without = compositeStack(ctx, colors(target));
        const style = getComputedStyle(target);
        const image = style.backgroundImage !== "none";
        if (image || differ(withTarget, without, epsilon)) {
          mismatches.push({
            state: stateName,
            rowIndex,
            element: describeElement(target),
            own: image ? `image ${style.backgroundImage}` : `rgba(${withTarget.join(",")})`,
            expected: `rgba(${without.join(",")})`,
          });
        }
      }
      const marker = row.querySelector<HTMLElement>("[data-grid-marker-cell][data-row-selected]");
      if (marker === null) return;
      const skipMarker = (reason: string) => coverage.skipped.push({ state: stateName, rowIndex, element: `selected marker ${describeElement(marker)}`, reason });
      const cells = [...row.querySelectorAll<HTMLElement>('[role="gridcell"]:not([data-grid-marker-cell])')];
      const pair = cells.find((cell) => cell.getAttribute("aria-selected") === "true") ?? null;
      const [markerRect, pairRect] = [visibleRect(marker), pair && visibleRect(pair)];
      if (pair === null) skipMarker("no selected cell in its row to pair with");
      else if (markerRect === null || pairRect === null) skipMarker("it or its selected cell lies outside the view");
      else {
        coverage.checked++;
        const [own, expected] = [unionTintBeside(ctx, markerRect), unionTintBeside(ctx, pairRect)];
        if (differ(own, expected, epsilon)) mismatches.push({ state: stateName, rowIndex, element: `selected marker ${describeElement(marker)}`, own: `rgba(${own.join(",")})`, expected: `rgba(${expected.join(",")})` });
      }
    });
  } finally {
    guard.remove();
  }
  return { mismatches, coverage };
}

/**
 * Drives each state through the real UI, then asserts that no element inside a row paints a colour that differs from what sits under it.
 * It also fails when a state skipped a painting element or checked nothing, since the claim then covers less than it says.
 */
export async function expectNoPaintMismatch(grid: HTMLElement, states: readonly PaintState[], options: PaintParityOptions = {}): Promise<PaintCoverage[]> {
  const found: PaintMismatch[] = [];
  const coverage: PaintCoverage[] = [];
  for (const state of states) {
    await state.apply();
    await nextFrame();
    await nextFrame();
    const result = collectPaintMismatches(grid, state.name, options);
    found.push(...result.mismatches);
    coverage.push(result.coverage);
  }
  const counts = coverage.map((c) => `[${c.state}] checked ${c.checked}, skipped ${c.skipped.length}`).join("\n");
  if (found.length > 0) {
    const lines = found.slice(0, 20).map((m) => `[${m.state}] row ${m.rowIndex} ${m.element}: paints ${m.own}, expected ${m.expected}`);
    throw new Error(`Paint mismatch in ${found.length} place(s):\n${lines.join("\n")}\n${counts}`);
  }
  const skipped = coverage.flatMap((c) => c.skipped);
  if (skipped.length > 0) {
    const lines = skipped.slice(0, 20).map((s) => `[${s.state}] row ${s.rowIndex} ${s.element}: ${s.reason}`);
    throw new Error(`Paint parity skipped ${skipped.length} painting element(s):\n${lines.join("\n")}\n${counts}`);
  }
  const empty = coverage.filter((c) => c.checked === 0);
  if (empty.length > 0) throw new Error(`Paint parity checked nothing in ${empty.map((c) => `[${c.state}]`).join(", ")}:\n${counts}`);
  return coverage;
}
