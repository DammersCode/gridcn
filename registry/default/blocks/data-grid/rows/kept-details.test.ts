import { describe, expect, it } from "vitest";
import { Activity } from "react";
import { nextKept, ReactActivity, type Kept } from "./kept-details";

const empty: Kept = { order: [], shown: new Set() };
const all = () => true;

describe("nextKept", () => {
  it("puts the shown details first and tracks them", () => {
    const kept = nextKept(empty, new Set(["a", "b"]), 2, all);
    expect(kept.order).toEqual(["a", "b"]);
    expect([...kept.shown]).toEqual(["a", "b"]);
  });

  it("keeps a detail that left the window as the most recent hidden one", () => {
    const one = nextKept(empty, new Set(["a"]), 2, all);
    const two = nextKept(one, new Set(["b"]), 2, all);
    expect(two.order).toEqual(["b", "a"]);
  });

  it("evicts the oldest hidden detail past the count", () => {
    let kept = empty;
    for (const id of ["a", "b", "c", "d"]) kept = nextKept(kept, new Set([id]), 2, all);
    expect(kept.order).toEqual(["d", "c", "b"]);
  });

  it("moves a detail that is shown again to the front", () => {
    let kept = empty;
    for (const id of ["a", "b", "c"]) kept = nextKept(kept, new Set([id]), 2, all);
    kept = nextKept(kept, new Set(["a"]), 2, all);
    expect(kept.order).toEqual(["a", "c", "b"]);
  });

  it("drops an id whose row left the view", () => {
    const one = nextKept(empty, new Set(["a", "b"]), 2, all);
    expect(nextKept(one, new Set(["b"]), 2, (id) => id !== "a").order).toEqual(["b"]);
  });

  it("returns the same object when nothing changed", () => {
    const one = nextKept(empty, new Set(["a"]), 2, all);
    expect(nextKept(one, new Set(["a"]), 2, all)).toBe(one);
  });
});

describe("ReactActivity", () => {
  it("is React's Activity on a React that has it", () => {
    expect(ReactActivity).toBe(Activity);
  });
});
