// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BenchmarkButton } from "../components/benchmark-button";
import { DEV_MODE_WARNING } from "../app/benchmark/_lib/environment";

const pages = ["run-benchmark", "benchmark-results"];

describe("benchmark entry points", () => {
  it("renders a Benchmark link to /benchmark", () => {
    const view = render(<BenchmarkButton />);
    const link = view.getByText("Benchmark").closest("a");
    expect(link?.getAttribute("href")).toBe("/benchmark");
  });

  it.each(pages)("%s docs page shows the button", (page) => {
    const mdx = readFileSync(`content/docs/(evaluate)/performance/${page}.mdx`, "utf8");
    expect(mdx).toContain("<BenchmarkButton />");
  });

  it("keeps the dev warning about gridcn only", () => {
    expect(DEV_MODE_WARNING).not.toMatch(/architecture/i);
  });
});
