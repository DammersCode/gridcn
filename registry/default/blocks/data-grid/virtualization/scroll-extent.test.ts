import { describe, expect, it } from "vitest";
import { baseVirtual, createScrollScaler, type ScrollExtent } from "./scroll-extent";

// 1M rows x 36 px plus a 36 px header in a 400 px viewport, capped at 15M px.
const extent: ScrollExtent = { realMax: 15_000_000 - 400, virtualMax: 36_000_036 - 400, viewport: 400 };
const k = extent.virtualMax / extent.realMax;

function fakeElement() {
  type Listener = (event: { deltaY: number; shiftKey: boolean }) => void;
  const listeners = new Map<string, Listener>();
  const element = { scrollTop: 0, addEventListener: (type: string, fn: Listener) => listeners.set(type, fn), removeEventListener: (type: string) => listeners.delete(type) };
  const fire = (type: string, deltaY = 0, shiftKey = false) => listeners.get(type)?.({ deltaY, shiftKey });
  return { element: element as unknown as HTMLElement, wheel: (deltaY = 100, shiftKey = false) => fire("wheel", deltaY, shiftKey), touch: (type: "touchmove" | "touchend" | "touchcancel") => fire(type) };
}

/** Wheels from `start` to the edge in `step` px ticks without a settle; returns each tick's content move. */
function wheelToEdge(start: number, step: number) {
  const { element, wheel } = fakeElement();
  const scaler = createScrollScaler(element);
  let real = start;
  let virtual = scaler.read(real, extent);
  const moves: number[] = [];
  while (step > 0 ? real < extent.realMax : real > 0) {
    wheel();
    real = Math.min(extent.realMax, Math.max(0, real + step));
    const next = scaler.read(real, extent);
    moves.push(next - virtual);
    virtual = next;
  }
  return { moves, virtual };
}

describe("scroll-extent", () => {
  it("is the identity when the content fits", () => {
    const fits: ScrollExtent = { realMax: 9_600, virtualMax: 9_600, viewport: 400 };
    for (const real of [0, 1, 37, 4_800, 9_599, 9_600]) expect(baseVirtual(real, fits)).toBe(real);
    const scaler = createScrollScaler(fakeElement().element);
    expect(scaler.read(1_234, fits)).toBe(1_234);
    expect(scaler.toReal(4_321, fits)).toBe(4_321);
  });

  it("maps both ends exactly and every real px to less than one row", () => {
    expect(baseVirtual(0, extent)).toBe(0);
    expect(baseVirtual(extent.realMax, extent)).toBe(extent.virtualMax);
    let previous = 0;
    for (let real = 1; real <= extent.realMax; real += 997) {
      const virtual = baseVirtual(real, extent);
      expect(virtual).toBeGreaterThanOrEqual(previous);
      previous = virtual;
    }
    for (let real = 1_000_000; real < 1_000_100; real++) expect(baseVirtual(real + 1, extent) - baseVirtual(real, extent)).toBeLessThan(36);
  });

  it("lands a content target exactly and moves a wheel tick 1:1", () => {
    const { element, wheel } = fakeElement();
    const scaler = createScrollScaler(element);
    const real = scaler.toReal(20_000_017, extent);
    expect(scaler.read(real, extent)).toBe(20_000_017);
    wheel();
    expect(scaler.read(real + 100, extent)).toBe(20_000_117);
    expect(scaler.settleTarget(real + 100, extent)).not.toBeNull();
  });

  it("keeps the content top across a resize and folds the drift back in at a settle", () => {
    const { element, wheel } = fakeElement();
    const scaler = createScrollScaler(element);
    const real = scaler.toReal(20_000_000, extent);
    scaler.read(real, extent);
    wheel();
    expect(scaler.read(real + 300, extent)).toBe(20_000_300);
    const grown = { ...extent, virtualMax: extent.virtualMax + 5_000 };
    expect(scaler.read(real + 300, grown)).toBe(20_000_300);
    const target = scaler.settleTarget(real + 300, grown)!;
    expect(scaler.toReal(20_000_300, grown)).toBe(target);
    expect(scaler.read(target, grown)).toBe(20_000_300);
    expect(scaler.settleTarget(target, grown)).toBeNull();
  });

  it("moves the content by a shift without a real scroll", () => {
    const scaler = createScrollScaler(fakeElement().element);
    const real = scaler.toReal(20_000_000, extent);
    scaler.read(real, extent);
    scaler.shift(120);
    expect(scaler.read(real, extent)).toBe(20_000_120);
  });

  it("keeps the late ticks of one wheel gesture 1:1 until the settle", () => {
    const { element, wheel } = fakeElement();
    const scaler = createScrollScaler(element);
    let real = scaler.toReal(20_000_000, extent);
    scaler.read(real, extent);
    wheel();
    const moves = [];
    for (let tick = 0; tick < 20; tick++) {
      const before = scaler.read(real, extent);
      real += 6;
      moves.push(scaler.read(real, extent) - before);
    }
    expect(moves.every((move) => move === 6)).toBe(true);
    scaler.settleTarget(real, extent);
    const before = scaler.read(real, extent);
    expect(scaler.read(real + 6, extent) - before).toBe(Math.round((real + 6) * k) - before);
  });

  it("moves a wheel tick 1:1 when the settle of the tick before lands between its wheel event and its scroll", () => {
    const { element, wheel } = fakeElement();
    const scaler = createScrollScaler(element);
    const start = scaler.toReal(20_000_000, extent);
    scaler.read(start, extent);
    wheel();
    const moved = scaler.read(start + 100, extent);
    wheel();
    const target = scaler.settleTarget(start + 100, extent) ?? start + 100;
    expect(scaler.toReal(moved, extent)).toBe(target);
    expect(scaler.read(target, extent)).toBe(moved);
    expect(scaler.read(target + 100, extent)).toBe(moved + 100);
  });

  it.each([
    ["a sideways wheel", ({ wheel }: ReturnType<typeof fakeElement>) => wheel(0)],
    ["a shift wheel", ({ wheel }: ReturnType<typeof fakeElement>) => wheel(100, true)],
    [
      "a sideways touch pan",
      ({ touch }: ReturnType<typeof fakeElement>) => {
        touch("touchmove");
        touch("touchend");
      },
    ],
    [
      "a cancelled touch pan",
      ({ touch }: ReturnType<typeof fakeElement>) => {
        touch("touchmove");
        touch("touchcancel");
      },
    ],
  ])("ends the gesture at the settle after %s, so a later thumb drag keeps the gain", (_, pan) => {
    const fake = fakeElement();
    const scaler = createScrollScaler(fake.element);
    const start = scaler.toReal(20_000_000, extent);
    scaler.read(start, extent);
    pan(fake);
    scaler.read(start, extent);
    scaler.settleTarget(start, extent);
    expect(scaler.read(start + 10, extent)).toBe(baseVirtual(start + 10, extent));
  });

  it.each([
    ["bottom", 2_000_000, 100],
    ["top", 12_000_000, -100],
  ] as const)("lands on the %s edge after a long wheel run without a settle, each tick under (k + 2) times the wheel step", (edge, start, step) => {
    const { moves, virtual } = wheelToEdge(start, step);
    expect(virtual).toBe(edge === "bottom" ? extent.virtualMax : 0);
    for (const move of moves) {
      expect(Math.sign(move) === Math.sign(step) || move === 0).toBe(true);
      expect(Math.abs(move)).toBeLessThanOrEqual((k + 2) * Math.abs(step));
    }
  });
});
