import { describe, expect, it } from "vitest";
import { subtractRuns } from "./subtract-runs";

describe("subtractRuns", () => {
  it.each([
    { a: [[0, 10]], b: [[3, 5]], out: [[0, 3], [5, 10]] },
    { a: [[0, 4], [6, 10]], b: [[2, 8]], out: [[0, 2], [8, 10]] },
    { a: [[0, 3]], b: [[0, 3]], out: [] },
    { a: [[2, 5]], b: [[0, 2], [5, 9]], out: [[2, 5]] },
    { a: [[0, 10]], b: [], out: [[0, 10]] },
    { a: [[0, 2], [4, 6]], b: [[1, 5]], out: [[0, 1], [5, 6]] },
  ])("takes $b out of $a", ({ a, b, out }) => {
    expect(subtractRuns(a as [number, number][], b as [number, number][])).toEqual(out);
  });
});
