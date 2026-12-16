import { userEvent } from "vitest/browser";
import { afterAll, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType } from "../data-grid-date-time";
import "@/app/global.css";

const calendar = vi.hoisted(() => {
  let release = () => {};
  const loaded = new Promise<void>((resolve) => (release = resolve));
  return { loaded, release: () => release() };
});

// Holds the lazy calendar chunk, so the input is the only control of the popup.
vi.mock("../date-time-calendar", async (importOriginal) => {
  await calendar.loaded;
  return importOriginal();
});

// released after the last run, so a retry or a repeat still sees the lone input, and the pending import settles before teardown
afterAll(async () => {
  calendar.release();
  await import("../date-time-calendar");
});

type Row = { id: string; at: string | null };

const columns = defineColumns<Row>()([{ id: "at", header: "Starts", accessorKey: "at", type: "dateTime", width: 220 }] as const);

const editor = () => document.querySelector<HTMLElement>("[data-grid-cell-editor]");
const inputOf = () => editor()?.querySelector<HTMLInputElement>("input") ?? null;

describe("dateTime editor before the calendar loads", () => {
  it("keeps Tab and Shift+Tab on the input and keeps the draft", async () => {
    const changes: (readonly Row[])[] = [];
    await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-27T13:30:00.000Z" }]} onDataChange={(rows) => changes.push(rows)} columns={columns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="at"]')!);
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
    inputOf()!.select();
    await userEvent.keyboard("2026-01-01 10:00");
    expect(editor()?.querySelector('[aria-busy="true"]')).not.toBeNull();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(inputOf());
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(inputOf());
    expect(editor()?.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(inputOf()?.value).toBe("2026-01-01 10:00");
    expect(changes).toHaveLength(0);
  });
});
