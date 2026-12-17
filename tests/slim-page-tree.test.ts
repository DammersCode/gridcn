import type { Root } from "fumadocs-core/page-tree";
import { describe, expect, it } from "vitest";
import { footerItems, slimPageTree } from "@/lib/slim-page-tree";

const tree: Root = {
  name: "Docs",
  children: [
    { type: "page", name: "Intro", url: "/docs", description: "Start here", icon: "home", $ref: "index.mdx" },
    {
      type: "folder",
      name: "Guides",
      description: "Task guides",
      index: { type: "page", name: "Guides", url: "/docs/guides", description: "All guides", $ref: "guides/index.mdx" },
      children: [
        { type: "page", name: "Sort", url: "/docs/guides/sort", description: "Sort rows" },
        { type: "page", name: "Site", url: "https://example.com", external: true, description: "Elsewhere" },
        { type: "page", name: "Filter", url: "/docs/guides/filter", description: "Filter rows" },
      ],
    },
  ],
};

const tabbed: Root = {
  name: "Docs",
  children: [
    {
      type: "folder",
      name: "Learn",
      root: true,
      children: [
        { type: "page", name: "Install", url: "/docs/install", description: "Install it" },
        { type: "page", name: "First grid", url: "/docs/first-grid", description: "Render a grid" },
      ],
    },
    {
      type: "folder",
      name: "Reference",
      root: true,
      index: { type: "page", name: "Reference", url: "/docs/reference", description: "All APIs" },
      children: [{ type: "page", name: "Props", url: "/docs/reference/props", description: "Grid props" }],
    },
  ],
};

describe("slimPageTree", () => {
  it("drops page descriptions only, keeping icons, refs and folder descriptions", () => {
    expect(slimPageTree(tree).children).toEqual([
      { type: "page", name: "Intro", url: "/docs", icon: "home", $ref: "index.mdx" },
      {
        type: "folder",
        name: "Guides",
        description: "Task guides",
        index: { type: "page", name: "Guides", url: "/docs/guides", $ref: "guides/index.mdx" },
        children: [
          { type: "page", name: "Sort", url: "/docs/guides/sort" },
          { type: "page", name: "Site", url: "https://example.com", external: true },
          { type: "page", name: "Filter", url: "/docs/guides/filter" },
        ],
      },
    ]);
  });
});

describe("footerItems", () => {
  it("returns the neighbours with descriptions, skipping external pages", () => {
    expect(footerItems(tree, "/docs/guides/sort")).toEqual({
      previous: { name: "Guides", url: "/docs/guides", description: "All guides" },
      next: { name: "Filter", url: "/docs/guides/filter", description: "Filter rows" },
    });
  });

  it("has no previous on the first page and nothing for an unknown url", () => {
    expect(footerItems(tree, "/docs")).toEqual({
      previous: undefined,
      next: { name: "Guides", url: "/docs/guides", description: "All guides" },
    });
    expect(footerItems(tree, "/docs/missing")).toEqual({});
  });

  it("stays inside the page's root folder and shows nothing on a root folder's index", () => {
    expect(footerItems(tabbed, "/docs/first-grid")).toEqual({
      previous: { name: "Install", url: "/docs/install", description: "Install it" },
      next: undefined,
    });
    expect(footerItems(tabbed, "/docs/reference")).toEqual({});
  });
});
