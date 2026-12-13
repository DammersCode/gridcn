import { page, userEvent } from "vitest/browser";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { lookupCellType } from "../../data-grid-lookup/data-grid-lookup";
import { multiSelectCellType } from "../../data-grid-multi-select/data-grid-multi-select";
import { dateTimeCellType } from "../data-grid-date-time";
import { untilStable } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import "@/app/global.css";

type Row = { id: string; at: string | null; owner: string; tags: string[] };

const columns = defineColumns<Row>()([
  { id: "at", header: "Starts", accessorKey: "at", type: "dateTime", width: 160 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "lookup", width: 160, options: { fetchOptions: async () => [] } },
  { id: "tags", header: "Tags", accessorKey: "tags", type: "multiSelect", width: 160, options: { choices: ["a", "b"] } },
] as const);

const rows: Row[] = [{ id: "r0", at: "2026-11-27T13:30:00.000Z", owner: "a", tags: ["a"] }];

it.each(["at", "owner", "tags"])("the %s editor opens at the right edge of its cell in a right-to-left grid on a left-to-right page", async (columnId) => {
  await page.viewport(1280, 800);
  const screen = await render(<DataGrid defaultData={rows} columns={columns} cellTypes={{ dateTime: dateTimeCellType, lookup: lookupCellType, multiSelect: multiSelectCellType }} getRowId={(r) => r.id} direction="rtl" className="h-[420px] w-[680px]" />);
  const cell = document.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!;
  await userEvent.click(cell);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.querySelector("[data-grid-cell-editor]")).not.toBeNull();
  // the popup opens with a zoom-in, and its box is scaled until the animation ends
  await untilStable(() => document.querySelector("[data-grid-cell-editor]")!.getBoundingClientRect().right);
  const popup = document.querySelector("[data-grid-cell-editor]")!.getBoundingClientRect();
  const box = cell.getBoundingClientRect();
  expect(popup.right).toBeLessThanOrEqual(box.right + 0.5);
  expect(popup.right).toBeGreaterThan(box.right - 20);
  await screen.unmount();
});
