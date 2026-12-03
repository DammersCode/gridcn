import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

const rows = Array.from({ length: 10 }, (_, i) => ({ id: String(i) }));
const props = (extra: object) =>
  ({ defaultData: rows, columns: [{ id: "id", header: "Id", accessorKey: "id" }], getRowId: (r: unknown) => (r as { id: string }).id, paginationMode: "client", ...extra }) as unknown as InternalSyncProps;

describe("a pageSize prop that is not a usable size counts as unset (every row)", () => {
  it.each([
    ["NaN", Number.NaN, 10],
    ["Infinity", Number.POSITIVE_INFINITY, 10],
    ["0", 0, 10],
    ["-1", -1, 10],
    ["-Infinity", Number.NEGATIVE_INFINITY, 10],
    ["2.5", 2.5, 2],
  ])("%s at mount keeps a sane view", (_, pageSize, shown) => {
    expect(createDataGridStore(props({ pageSize })).getState().viewIndex).toHaveLength(shown);
  });

  it("NaN and Infinity in a later sync keep a sane view", () => {
    for (const pageSize of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const store = createDataGridStore(props({ pageSize: 4 }));
      getInternalActions(store)._syncProps(props({ pageSize }));
      expect(store.getState().viewIndex).toHaveLength(10);
    }
  });
});
