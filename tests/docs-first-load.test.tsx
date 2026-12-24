import { build, type Plugin } from "esbuild";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BindingChips } from "@/components/binding-chips";
import { BindingChips as AddonBindingChips } from "@/registry/default/blocks/data-grid-keybindings/binding-label";

/** Stops at dynamic imports, and at the generated MDX collections, which exist only after a build. */
const staticImportsOnly: Plugin = {
  name: "static-imports-only",
  setup(b) {
    b.onResolve({ filter: /.*/ }, ({ kind, path }) => (kind === "dynamic-import" || path.startsWith("collections/") ? { path, external: true } : undefined));
  },
};

async function firstLoadFiles(entry: string): Promise<string[]> {
  const { metafile } = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, format: "esm", platform: "node", packages: "external", tsconfig: "tsconfig.json", jsx: "automatic", logLevel: "silent", plugins: [staticImportsOnly] });
  return Object.keys(metafile.inputs);
}

describe("first load of the docs site", () => {
  it("the MDX components that every docs page shares load the grid only through a dynamic import", async () => {
    const files = await firstLoadFiles("components/mdx.tsx");
    expect(files).toEqual(expect.arrayContaining(["components/keymap-table.tsx", "components/registry-examples.tsx"]));
    expect(files).not.toContain("registry/default/blocks/data-grid/data-grid.tsx");
  });

  it("the search function loads the type generator, and with it the TypeScript compiler, only through a dynamic import", async () => {
    const files = await firstLoadFiles("app/api/search/route.ts");
    expect(files).toContain("lib/source.tsx");
    expect(files).not.toContain("lib/type-generator.ts");
  });

  it.each(["mod+c", "shift+arrowdown", "mod+shift+z", "f2"])("the keymap table shows %s with the markup of the add-on's chips", (binding) => {
    expect(renderToString(<BindingChips binding={binding} />)).toBe(renderToString(<AddonBindingChips binding={binding} />));
  });
});
