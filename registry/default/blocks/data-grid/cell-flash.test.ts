import { describe, expect, it } from "vitest";
import { FLASH_KEYFRAMES } from "./cell";

describe("cell flash keyframes", () => {
  it("turn the flash off under prefers-reduced-motion", () => {
    expect(FLASH_KEYFRAMES).toContain("@media (prefers-reduced-motion:reduce){[data-flash]{animation:none!important}}");
  });
});
