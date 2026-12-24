import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the docs page reserves the width of the contents list on the article, which the browser paints first", () => {
  const library = readFileSync("node_modules/fumadocs-ui/dist/layouts/docs/page/slots/toc.js", "utf8");
  const width = /xl:layout:\[--fd-toc-width:[^\]]+\]/.exec(library)?.[0];
  expect(width).toBeDefined();
  expect(readFileSync("app/docs/[[...slug]]/page.tsx", "utf8")).toContain(`'${width}'`);
});
