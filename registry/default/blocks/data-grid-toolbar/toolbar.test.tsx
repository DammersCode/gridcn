import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridToolbar } from "./toolbar";

afterEach(cleanup);

const columns = defineColumns<{ id: string }>()([{ id: "id", header: "Id", accessorKey: "id", type: "text", width: 100 }] as const);

const mount = (props: { "aria-label"?: string } = {}, labels?: { toolbar: { toolbarAriaLabel: string } }) =>
  render(
    <DataGridProvider data={[] as { id: string }[]} columns={columns} getRowId={(r) => r.id} labels={labels as never}>
      <DataGridToolbar {...props} />
    </DataGridProvider>,
  );

describe("DataGridToolbar name", () => {
  it("is a named group by default", () => {
    mount();
    expect(screen.getByRole("group", { name: "Grid toolbar" })).toBeTruthy();
  });

  it("takes the name from labels or from aria-label", () => {
    mount({}, { toolbar: { toolbarAriaLabel: "Barre" } });
    expect(screen.getByRole("group", { name: "Barre" })).toBeTruthy();
    cleanup();
    mount({ "aria-label": "Orders toolbar" });
    expect(screen.getByRole("group", { name: "Orders toolbar" })).toBeTruthy();
  });
});
