import { describe, expect, it } from "vitest";
import { predictFit, rememberMeasures } from "../multi-select-chip-fit";

const lone = { labels: ["a"], more: "", total: 1 };
const measured = { available: 100, gap: 4, chips: [20], overflow: 0 };

describe("chip-fit column box cache", () => {
  it("forgets the oldest column box past its cap, so generated column ids cannot grow it without bound", () => {
    const element = document.createElement("div");
    for (let i = 0; i < 2001; i++) rememberMeasures(`col-${i}`, element, lone, measured);
    expect(predictFit("col-0", "k", lone)).toBeNull();
    expect(predictFit("col-2000", "k", lone)).not.toBeNull();
  });

  it("keeps a column box that was measured again", () => {
    const element = document.createElement("div");
    rememberMeasures("kept", element, lone, measured);
    for (let i = 0; i < 1999; i++) rememberMeasures(`other-${i}`, element, lone, measured);
    rememberMeasures("kept", element, lone, measured);
    rememberMeasures("last", element, lone, measured);
    expect(predictFit("kept", "k", lone)).not.toBeNull();
  });
});
