// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { ServerSpecError } from "./parse-server-spec";
import { type ParsedTreeSelection, parseTreeSelection } from "./parse-tree-selection";
import { fakeTreeServer, treeRowsOf } from "./tree-fake-server.test-helper";

const columns = ["name", "n"];
const EMPTY_SPEC = { sorts: [], filters: [], searchText: "" };
const body = (selection: Record<string, unknown>) => ({ selection: { mode: "tree", all: false, checkedIds: [], uncheckedIds: [], exactIds: [], mixedIds: [], count: null, spec: EMPTY_SPEC, ...selection } });
const pathOf = (input: unknown, options: Parameters<typeof parseTreeSelection>[1] = { columns }): string | undefined => {
  try {
    parseTreeSelection(input, options);
  } catch (error) {
    if (error instanceof ServerSpecError) return error.path;
    throw error;
  }
  return undefined;
};

describe("parseTreeSelection: bounds", () => {
  it("returns all, the four lists, and the parsed spec", () => {
    const spec = { sorts: [{ columnId: "n", direction: "asc" }], filters: [], searchText: "a", extra: 1 };
    expect(parseTreeSelection(body({ all: true, checkedIds: ["a"], uncheckedIds: ["b"], exactIds: ["c"], mixedIds: ["a"], spec }), { columns })).toEqual({
      all: true,
      checkedIds: ["a"],
      uncheckedIds: ["b"],
      exactIds: ["c"],
      mixedIds: ["a"],
      spec: { sorts: [{ columnId: "n", direction: "asc" }], filters: [], searchText: "a" },
    });
  });

  it("refuses a body without a tree selection", () => {
    expect(pathOf(null)).toBe("selection");
    expect(pathOf({ selection: [] })).toBe("selection");
    expect(pathOf(body({ mode: "allMatching" }))).toBe("selection.mode");
    expect(pathOf(body({ all: "true" }))).toBe("selection.all");
    expect(pathOf(body({ checkedIds: undefined }))).toBe("selection.checkedIds");
    expect(pathOf(body({ mixedIds: "a" }))).toBe("selection.mixedIds");
  });

  it("refuses an id that is not a non-empty string of at most 1,024 characters", () => {
    expect(pathOf(body({ checkedIds: ["a", ""] }))).toBe("selection.checkedIds[1]");
    expect(pathOf(body({ uncheckedIds: [7] }))).toBe("selection.uncheckedIds[0]");
    expect(pathOf(body({ exactIds: ["x".repeat(1025)] }))).toBe("selection.exactIds[0]");
    expect(pathOf(body({ mixedIds: [null] }))).toBe("selection.mixedIds[0]");
    expect(pathOf(body({ exactIds: ["x".repeat(1024)] }))).toBeUndefined();
  });

  it("holds at most 100,000 ids in the four lists together, counted before any id is read", () => {
    const half = Array.from({ length: 50_000 }, (_, index) => `r${index}`);
    expect(pathOf(body({ checkedIds: half, uncheckedIds: half }))).toBeUndefined();
    expect(pathOf(body({ checkedIds: half, uncheckedIds: half, mixedIds: [7] }))).toBe("selection");
  });

  it("checks the spec with the caller's column rules and reports its paths under selection.spec", () => {
    expect(pathOf(body({ spec: null }))).toBe("selection.spec");
    expect(pathOf(body({ spec: { filters: [{ columnId: "secret", operator: "equals", value: "a" }] } }))).toBe("selection.spec.filters[0].columnId");
    expect(pathOf(body({ spec: { sorts: [{ columnId: "n", direction: "asc" }] } }), { columns: { n: { sortable: false } } })).toBe("selection.spec.sorts[0].columnId");
  });
});

describe("parseTreeSelection: evaluating a selection", () => {
  // r0 (r0.c0 (r0.c0.g0, r0.c0.g1), r0.c1, r0.c2), r1, r2 (r2.c0, r2.c1, r2.c2), r3
  const server = fakeTreeServer(treeRowsOf(4));

  /** The rows of the server's tree answer for `spec`: the matches and their ancestors. */
  async function treeResult(spec: ServerSpec): Promise<Set<string>> {
    const kept = new Set<string>();
    const read = async (parentId: string | null): Promise<void> => {
      const answer = await server.fetchRows({ spec, start: 0, end: Number.MAX_SAFE_INTEGER, cursor: undefined, reason: "load", signal: new AbortController().signal, tree: { parentId } });
      for (const row of answer.rows) {
        kept.add(row.id);
        await read(row.id);
      }
    };
    await read(null);
    return kept;
  }

  /** The rows a handler selects: a top-down walk that carries whether the parent passes a check to its children. */
  async function selectedRows(input: unknown): Promise<string[]> {
    const { all, checkedIds, uncheckedIds, exactIds, mixedIds, spec }: ParsedTreeSelection = parseTreeSelection(input, { columns });
    const [checked, unchecked, exact, mixed] = [checkedIds, uncheckedIds, exactIds, mixedIds].map((ids) => new Set(ids));
    const kept = await treeResult(spec);
    const selected: string[] = [];
    const walk = (parent: string | null, inherited: boolean) => {
      for (const row of server.rows.filter((candidate) => candidate.parent === parent)) {
        const decided = checked!.has(row.id) || exact!.has(row.id);
        const passes = checked!.has(row.id) || (inherited && !exact!.has(row.id) && !unchecked!.has(row.id));
        if ((decided || (inherited && !unchecked!.has(row.id))) && !mixed!.has(row.id) && (decided || kept.has(row.id))) selected.push(row.id);
        walk(row.id, passes);
      }
    };
    walk(null, all);
    return selected;
  }

  it("a checked parent passes its check to every row below it", async () => {
    expect(await selectedRows(body({ checkedIds: ["r0"] }))).toEqual(["r0", "r0.c0", "r0.c0.g0", "r0.c0.g1", "r0.c1", "r0.c2"]);
  });

  it("an unchecked child under a checked parent drops with its subtree, and the mixed parent drops", async () => {
    expect(await selectedRows(body({ checkedIds: ["r0"], uncheckedIds: ["r0.c0"], mixedIds: ["r0"] }))).toEqual(["r0.c1", "r0.c2"]);
  });

  it("an exact row is selected alone, and its subtree acts as unchecked", async () => {
    expect(await selectedRows(body({ exactIds: ["r2"] }))).toEqual(["r2"]);
    expect(await selectedRows(body({ exactIds: ["r2"], checkedIds: ["r2.c1"] }))).toEqual(["r2", "r2.c1"]);
  });

  it("all selects every row with no decision, and a decision overrides it", async () => {
    expect(await selectedRows(body({ all: true }))).toHaveLength(server.rows.length);
    expect(await selectedRows(body({ all: true, uncheckedIds: ["r0.c0", "r2"] }))).toEqual(["r0", "r0.c1", "r0.c2", "r1", "r3"]);
  });

  it("an inherited check follows the spec, and a direct check survives a spec that hides its row", async () => {
    const spec = { ...EMPTY_SPEC, filters: [{ columnId: "name", operator: "contains", value: "grandchild" }] };
    expect(await selectedRows(body({ checkedIds: ["r0", "r2"], exactIds: ["r1"], spec }))).toEqual(["r0", "r0.c0", "r0.c0.g0", "r0.c0.g1", "r1", "r2"]);
  });
});
