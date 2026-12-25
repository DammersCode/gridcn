import { configure, getConfig } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

declare module "vitest" {
  interface ProvidedContext {
    strictMode: boolean;
    /** The device pixel ratio a `scale-*` browser starts with. */
    displayScale: number;
  }
}

/** Turns StrictMode off for the calling describe: for a cost budget of pure calls, which StrictMode runs twice on purpose. */
export function withoutStrictMode(): void {
  let saved = getConfig().reactStrictMode;
  beforeEach(() => {
    saved = getConfig().reactStrictMode;
    configure({ reactStrictMode: false });
  });
  afterEach(() => configure({ reactStrictMode: saved }));
}
