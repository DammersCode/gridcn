import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function freshWarnings() {
  vi.resetModules();
  return import("../root-dev-warnings");
}

describe("root dev warnings by environment", () => {
  it("picks the silent hooks in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warnings = await freshWarnings();
    expect(warnings.useHeightLimitWarning).toBe(warnings.useDensityWarning);
  });

  it("picks the silent hooks, and does not throw, where the build leaves no process", async () => {
    const env = process.env;
    vi.stubGlobal("process", undefined);
    const warnings = await freshWarnings().finally(() => vi.stubGlobal("process", { env }));
    expect(warnings.useHeightLimitWarning).toBe(warnings.useDensityWarning);
  });

  it("picks the checking hooks in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const warnings = await freshWarnings();
    expect(warnings.useHeightLimitWarning).not.toBe(warnings.useDensityWarning);
  });
});
