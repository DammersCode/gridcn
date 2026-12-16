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

  it("query-layer client samples throw the error code of the answer, not a generic text", () => {
    for (const page of ["(server)/data-modes/query-layer.mdx", "(server)/scroll-mode/page-queries-cursor.mdx", "(examples)/server-data-examples/orm-examples/drizzle-example.mdx"]) {
      const text = readFileSync(`content/docs/${page}`, "utf8");
      expect(text, page).not.toMatch(/throw new Error\("(The request|Request) failed"\)/);
    }
  });
});
