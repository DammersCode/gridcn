import { afterEach, expect, it, vi } from "vitest";
import type { AnyColumnDef } from "../types";

vi.mock("../sort-filter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sort-filter")>();
  return { ...actual, updateViewIndex: () => ({ viewIndex: [1, 0] }) };
});

const { incrementalViewIndex } = await import("./compute");

afterEach(() => vi.restoreAllMocks());

it("reports a divergence once per grid and names the sorted and filtered columns", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const columns = [{ id: "n", header: "N", accessorKey: "n" }] as AnyColumnDef[];
  const data = [{ n: 1 }, { n: 2 }];
  const grid = {};
  const run = () => incrementalViewIndex(data, columns, [{ columnId: "n", direction: "asc" }], [{ columnId: "n", operator: "notEmpty" }], [0, 1], [0], undefined, undefined, grid);
  expect(run()).toEqual([0, 1]);
  expect(run()).toEqual([0, 1]);
  expect(error).toHaveBeenCalledTimes(1);
  expect(String(error.mock.calls[0]![0])).toContain('sorts ["n"] and filters ["n"]');
});
