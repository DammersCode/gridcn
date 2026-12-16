import { describe, expect, it } from "vitest";
import { splitTscErrorsByOwner } from "../scripts/_lib.mjs";

describe("splitTscErrorsByOwner", () => {
  it("files an error under shipped when its file is an install target, with or without src/ and Windows separators", () => {
    const shipped = new Set(["components/data-grid/body.tsx", "components/data-grid-demo.tsx"]);
    const output = [
      "components/data-grid/body.tsx(3,1): error TS2375: Type is not assignable.",
      "src\\components\\data-grid-demo.tsx(9,2): error TS2379: Argument is not assignable.",
      "components/ui/calendar.tsx(165,12): error TS2375: Type is not assignable.",
      "  Types of property 'locale' are incompatible.",
      "Found 3 errors.",
    ].join("\r\n");
    const { shipped: own, other } = splitTscErrorsByOwner(output, shipped);
    expect(own).toHaveLength(2);
    expect(other).toEqual(["components/ui/calendar.tsx(165,12): error TS2375: Type is not assignable."]);
  });
});
