import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const orm = "content/docs/(examples)/server-data-examples/orm-examples/drizzle-example.mdx";

const blocks = (path: string) =>
  [...readFileSync(path, "utf8").matchAll(/```tsx[^\n]*\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");

describe("server docs samples", () => {
  it("every pages-mode server sample renders a pager", () => {
    const pagesMode = blocks(orm).filter((code) => code.includes("useDataGridServerRows") && !code.includes('mode: "scroll"'));
    expect(pagesMode.length).toBeGreaterThan(0);
    for (const code of pagesMode) expect(code).toContain("DataGridPaginationBar");
  });
});
