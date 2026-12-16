import { describe, expect, it } from "vitest";
import { seedGroupStore } from "./group-pages";
import { createGroupStore, landGroups, listFor } from "./group-lists";

const answer = { groups: [{ key: "a", childCount: 2, totalRowCount: 2 }], groupCount: 1, totalRowCount: 2 };

describe("group seed against the list kind", () => {
  it("landGroups fails on a rows list, so a groups answer never lands as rows", () => {
    const store = createGroupStore<string>([], 4);
    expect(landGroups(store, listFor(store, [], null), 0, answer.groups, 1, 0)).toBe("failed");
    expect(landGroups(createGroupStore<string>(["region"], 4), listFor(createGroupStore<string>(["region"], 4), [], null), 0, answer.groups, 1, 0)).not.toBe("failed");
  });

  it("rejects a groups seed for an empty groupBy, so the engine builds a fresh store", () => {
    expect(seedGroupStore<string>(answer, [], 4, 0, [])).toBeNull();
    expect(seedGroupStore<string>(answer, ["region"], 4, 0, [])).not.toBeNull();
  });
});
