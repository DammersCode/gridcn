import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType } from "../data-grid-date-time";
import "@/app/global.css";

type Row = { id: string; at: string | null };

const columns = defineColumns<Row>()([
  { id: "at", header: "Starts", accessorKey: "at", type: "dateTime", options: { timeZone: "Europe/Berlin" }, width: 220 },
  { id: "plain", header: "UTC", accessorKey: "at", type: "dateTime", width: 220 },
] as const);

const cellOf = (columnId = "at") => document.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!;
const editor = () => document.querySelector<HTMLElement>("[data-grid-cell-editor]");
const inputOf = () => editor()?.querySelector<HTMLInputElement>("input") ?? null;

async function startEdit(at: string | null, onDataChange?: (rows: readonly Row[]) => void): Promise<HTMLInputElement> {
  await render(<DataGrid defaultData={[{ id: "r0", at }]} onDataChange={onDataChange} columns={columns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(inputOf).not.toBeNull();
  return inputOf()!;
}

describe("dateTime cell", () => {
  it("shows the same text in the browser as on the server", async () => {
    await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-27T13:30:00.000Z" }]} columns={columns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[200px] w-[520px]" />);
    await expect.poll(() => cellOf("plain")?.textContent).toBe("Nov 27, 2026, 1:30 PM");
    expect(cellOf().textContent).toBe("Nov 27, 2026, 2:30 PM");
  });
});

describe("dateTime editor", () => {
  it("seeds the wall time of the column zone, focused, with the placeholder and the column label", async () => {
    const input = await startEdit("2026-11-27T13:30:00.000Z");
    expect(input.value).toBe("2026-11-27 14:30");
    expect(input.placeholder).toBe("yyyy-mm-dd hh:mm");
    expect(input.getAttribute("aria-label")).toBe("Starts");
    expect(input.dir).toBe("auto");
    expect(document.activeElement).toBe(input);
  });

  it("commits typed wall time as the canonical instant through onDataChange and returns the focus to the grid", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-03-29 02:30{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-03-29T01:30:00.000Z");
    await expect.poll(editor).toBeNull();
    expect(document.activeElement?.closest('[role="grid"]')).not.toBeNull();
  });

  it("keeps the editor open with aria-invalid on a draft that does not parse", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("next Friday{Enter}");
    expect(inputOf()?.getAttribute("aria-invalid")).toBe("true");
    expect(changes).toHaveLength(0);
    await userEvent.keyboard("{Control>}a{/Control}2026-11-28 09:00{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-11-28T08:00:00.000Z");
  });

  it("keeps the value on an unchanged draft, also the later side of a repeated hour", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-10-25T01:30:00.000Z", (rows) => changes.push(rows));
    expect(input.value).toBe("2026-10-25 02:30");
    await userEvent.keyboard("{Enter}");
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("a picked day replaces the day of the draft, keeps its time, and does not commit", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    await userEvent.click(editor()!.querySelector<HTMLElement>('[data-day="2026-11-15"] button')!);
    expect(input.value).toBe("2026-11-15 14:30");
    expect(document.activeElement).toBe(input);
    expect(changes).toHaveLength(0);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-11-15T13:30:00.000Z");
  });

  it("moves the focus from the input into the calendar with Tab and keeps the edit open", async () => {
    const changes: (readonly Row[])[] = [];
    await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar'] button")).not.toBeNull();
    await userEvent.keyboard("{Tab}");
    expect(editor()?.querySelector("[data-slot='calendar']")?.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(inputOf());
    expect(changes).toHaveLength(0);
  });

  it("a picked day keeps the time of a draft with a T separator", async () => {
    const input = await startEdit("2026-11-27T13:30:00.000Z");
    input.select();
    await userEvent.keyboard("2026-11-27T09:15");
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    await userEvent.click(editor()!.querySelector<HTMLElement>('[data-day="2026-11-15"] button')!);
    expect(input.value).toBe("2026-11-15 09:15");
  });

  it("keeps the display text in the cell while the editor is open", async () => {
    await startEdit("2026-11-27T13:30:00.000Z");
    expect(cellOf().textContent).toContain("Nov 27, 2026, 2:30 PM");
  });

  it("a picked day on an empty draft starts at 00:00", async () => {
    const input = await startEdit(null);
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar'] button")).not.toBeNull();
    const day = editor()!.querySelector<HTMLElement>("[data-day] button")!;
    await userEvent.click(day);
    expect(input.value).toMatch(/^\d{4}-\d{2}-\d{2} 00:00$/);
  });

  it("discards the draft on Escape and on a click outside", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-01-01 10:00{Escape}");
    await expect.poll(editor).toBeNull();
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
    inputOf()!.select();
    await userEvent.keyboard("2026-01-01 10:00");
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("leaves Enter and Escape of an IME composition to the composition", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-01-01 10:00");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(inputOf()).toBe(input);
    expect(changes).toHaveLength(0);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-01-01T09:00:00.000Z");
  });
});
