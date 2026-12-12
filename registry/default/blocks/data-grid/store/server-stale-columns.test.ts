import { expect, it } from "vitest";
import { serverSpecColumns } from "./server-stale";

it("leaves a blank server filter row out of the columns the spec reads", () => {
  const columns = serverSpecColumns({ sortMode: "client", sortState: [], filterMode: "server", searchText: "", filterState: [{ columnId: "name", operator: "contains", value: "a" }, { columnId: "age", operator: "gt", value: "" }] });
  expect(columns).toEqual(new Set(["name"]));
});
