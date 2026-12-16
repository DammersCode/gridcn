import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DataGrid, defineColumns } from "../data-grid";
import "@/app/global.css";

type Row = { id: string; name: string };

const rows: Row[] = [{ id: "r0", name: "Alice" }];
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 150 }] as const);

describe("live region inside a modal dialog", () => {
  it("is not hidden from assistive technology by the dialog", async () => {
    await render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Rows</DialogTitle>
          <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} className="h-[200px]" aria-label="People" />
        </DialogContent>
      </Dialog>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const region = document.querySelector("[data-grid-live-region]");
    expect(region).not.toBeNull();
    expect(region!.closest('[aria-hidden="true"], [inert]')).toBeNull();
  });
});
