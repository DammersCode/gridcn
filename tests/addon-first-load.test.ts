import { build, type Metafile } from "esbuild";
import { describe, expect, it } from "vitest";

/** The packages that the static imports of `entry` reach, and the imports of each file of its own folder that a dynamic `import()` loads. */
async function importGraph(entry: string) {
  const { metafile } = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, format: "esm", packages: "external", tsconfig: "tsconfig.json", jsx: "automatic", logLevel: "silent" });
  const inputs: Metafile["inputs"] = metafile.inputs;
  const packages = new Set<string>();
  const lazy = new Map<string, string[]>();
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const { path, kind, external } of inputs[file]?.imports ?? []) {
      if (kind === "dynamic-import" && !external && path.startsWith(entry.slice(0, entry.lastIndexOf("/") + 1))) lazy.set(path, (inputs[path]?.imports ?? []).map((target) => target.path));
      if (kind !== "import-statement") continue;
      if (external) packages.add(path);
      else visit(path);
    }
  };
  visit(entry);
  return { packages, lazy };
}

describe("first load of the add-ons", () => {
  it.each(["registry/default/blocks/data-grid-toolbar/data-grid-toolbar.ts", "registry/default/blocks/data-grid-sort-list/data-grid-sort-list.ts"])("%s loads @dnd-kit only through a dynamic import", async (entry) => {
    const { packages } = await importGraph(entry);
    expect(packages.has("react")).toBe(true);
    expect([...packages].filter((name) => name.startsWith("@dnd-kit/"))).toEqual([]);
  });

  // A lazy file that imports a module of the grid splits the bundler's merged grid module, which costs every grid page of the app.
  it.each(["registry/default/blocks/data-grid-toolbar/data-grid-toolbar.ts", "registry/default/blocks/data-grid-sort-list/data-grid-sort-list.ts"])("%s loads a lazy file that imports only react and @dnd-kit", async (entry) => {
    const { lazy } = await importGraph(entry);
    expect(lazy.size).toBeGreaterThan(0);
    for (const [file, imports] of lazy) expect([file, imports.filter((path) => !/^(react|react\/jsx-runtime|@dnd-kit\/[a-z/]+)$/.test(path))]).toEqual([file, []]);
  });
});
