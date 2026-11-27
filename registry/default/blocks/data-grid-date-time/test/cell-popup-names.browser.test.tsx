import axe from "axe-core";
import { userEvent } from "vitest/browser";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { lookupCellType } from "../../data-grid-lookup/data-grid-lookup";
import { dateTimeCellType } from "../data-grid-date-time";
import "@/app/global.css";

type Row = { id: string; at: string | null; day: string | null; note: string; owner: string };

const columns = defineColumns<Row>()([
  { id: "at", header: "Starts", accessorKey: "at", type: "dateTime", width: 200 },
  { id: "day", header: "Day", accessorKey: "day", type: "date", width: 140 },
  { id: "note", header: "Note", accessorKey: "note", type: "longText", width: 140 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "lookup", width: 140, options: { fetchOptions: async () => [] } },
] as const);

const rows: Row[] = [{ id: "r0", at: "2026-11-27T13:30:00.000Z", day: "2026-11-27", note: "text", owner: "a" }];
const popup = () => document.querySelector<HTMLElement>('[role="dialog"]');

it.each([
  ["at", "Starts"],
  ["day", "Day"],
  ["note", "Note"],
  ["owner", "Owner"],
])("names the %s editor popup after its column", async (columnId, name) => {
  const screen = await render(<DataGrid defaultData={rows} columns={columns} cellTypes={{ dateTime: dateTimeCellType, lookup: lookupCellType }} getRowId={(r) => r.id} className="h-[420px] w-[680px]" />);
  await userEvent.click(document.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!);
  await userEvent.keyboard("{Enter}");
  await expect.poll(popup).not.toBeNull();
  expect(popup()!.getAttribute("aria-label")).toBe(name);
  const result = await axe.run(popup()!, { rules: { region: { enabled: false } } });
  expect(result.violations.filter((v) => v.id === "aria-dialog-name")).toEqual([]);
  await screen.unmount();
});
