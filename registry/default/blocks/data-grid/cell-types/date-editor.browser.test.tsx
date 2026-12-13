import { StrictMode } from "react";
import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";
import { focusesButtonsAndLinks } from "../test/engine.test-helper";

type Row = { id: string; joined: string | null };

const columns = defineColumns<Row>()([{ id: "joined", header: "Joined", accessorKey: "joined", type: "date", width: 200 }] as const);

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="joined"]')!;
const editor = () => document.querySelector<HTMLElement>("[data-grid-cell-editor]");
const inputOf = () => editor()?.querySelector<HTMLInputElement>("input") ?? null;

async function startEdit(gridColumns: typeof columns, onDataChange?: (rows: readonly Row[]) => void): Promise<HTMLInputElement> {
  await render(<DataGrid defaultData={[{ id: "r0", joined: "2026-11-27" }]} onDataChange={onDataChange} columns={gridColumns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(inputOf).not.toBeNull();
  return inputOf()!;
}

describe("date editor typed text", () => {
  it("shows text that names no day as the cell error on Enter and keeps the value", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit(columns, (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("31.12.2026{Enter}");
    await expect.poll(() => cellOf().getAttribute("aria-invalid")).toBe("true");
    expect(cellOf().querySelector('[role="alert"]')?.textContent).toBe("Could not read this value.");
    expect(inputOf()?.value).toBe("31.12.2026");
    expect(changes).toHaveLength(0);
  });

  it("commits a typed day on a click outside", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit(columns, (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-12-01");
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(() => changes.at(-1)?.[0]?.joined).toBe("2026-12-01");
  });

  it("replaces the value with the typed key and keeps the next keys after it", async () => {
    const changes: (readonly Row[])[] = [];
    await render(<DataGrid defaultData={[{ id: "r0", joined: "2026-11-27" }]} onDataChange={(rows) => changes.push(rows)} columns={columns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("2");
    await expect.poll(() => inputOf()?.value).toBe("2");
    await userEvent.keyboard("026-12-02{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.joined).toBe("2026-12-02");
  });
});

describe("date editor", () => {
  it("moves Shift+Tab from the input to the last control of the editor, not to the cell behind it", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit(columns, (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar'] button")).not.toBeNull();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(editor()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(input);
    expect(changes).toHaveLength(0);
  });

  it("disables the calendar days outside min and max, so a click cannot commit them", async () => {
    const bounded = defineColumns<Row>()([{ id: "joined", header: "Joined", accessorKey: "joined", type: "date", width: 200, options: { min: "2026-11-10", max: "2026-11-28" } }] as const);
    await startEdit(bounded);
    const day = (n: string) => [...(editor()?.querySelectorAll<HTMLButtonElement>("[data-slot='calendar'] td:not([data-outside]) button") ?? [])].find((button) => button.textContent === n);
    await expect.poll(() => day("28")).toBeDefined();
    expect([day("9")!.disabled, day("10")!.disabled, day("28")!.disabled, day("29")!.disabled]).toEqual([true, false, false, true]);
  });

  it("commits no calendar day that typed text would refuse, such as with a min that is a date-time", async () => {
    const bounded = defineColumns<Row>()([{ id: "joined", header: "Joined", accessorKey: "joined", type: "date", width: 200, options: { min: "2026-11-10T00:00:00.000Z" } }] as const);
    const changes: (readonly Row[])[] = [];
    await startEdit(bounded, (rows) => changes.push(rows));
    const day = (n: string) => [...(editor()?.querySelectorAll<HTMLButtonElement>("[data-slot='calendar'] td:not([data-outside]) button") ?? [])].find((button) => button.textContent === n);
    await expect.poll(() => day("9")).toBeDefined();
    await userEvent.click(day("9")!);
    for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(changes).toHaveLength(0);
  });

  it("never sends a rejected calendar day again on Enter", async () => {
    let attempts = 0;
    // refuses the first commit only, so a resend of the rejected day would land
    const validate = () => (++attempts === 1 ? "not yet" : null);
    const checked = defineColumns<Row>()([{ id: "joined", header: "Joined", accessorKey: "joined", type: "date", width: 200, validate }] as const);
    const changes: (readonly Row[])[] = [];
    await startEdit(checked, (rows) => changes.push(rows));
    const day = (n: string) => [...(editor()?.querySelectorAll<HTMLButtonElement>("[data-slot='calendar'] td:not([data-outside]) button") ?? [])].find((button) => button.textContent === n);
    await expect.poll(() => day("15")).toBeDefined();
    await userEvent.click(day("15")!);
    await expect.poll(() => attempts).toBe(1);
    await userEvent.click(inputOf()!);
    await userEvent.keyboard("{Enter}");
    await expect.poll(editor).toBeNull();
    expect(changes.map((rows) => rows[0]!.joined)).not.toContain("2026-11-15");
  });

  it("keeps the typed draft and the editor on Shift+Tab and then Tab", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit(columns, (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar'] button")).not.toBeNull();
    input.select();
    await userEvent.keyboard("2026-12-01");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(inputOf());
    expect(inputOf()?.value).toBe("2026-12-01");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.joined).toBe("2026-12-01");
  });

  it("closes the popup on a click outside during an async validation, and the pending commit still lands", async () => {
    const changes: (readonly Row[])[] = [];
    const resolvers: (() => void)[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => new Promise<{ value: unknown }>((resolve) => resolvers.push(() => resolve({ value }))) } };
    const input = await startEdit([{ ...columns[0], validate: schema }] as unknown as typeof columns, (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-11-28{Enter}");
    await expect.poll(() => inputOf()?.readOnly).toBe(true);
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(editor).toBeNull();
    resolvers[0]!();
    await expect.poll(() => changes.at(-1)?.[0]?.joined).toBe("2026-11-28");
  });

  it("opens the popup again with the focus in the input when a validation rejects after a click outside closed it", async () => {
    const changes: (readonly Row[])[] = [];
    const resolvers: (() => void)[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<{ issues: { message: string }[] }>((resolve) => resolvers.push(() => resolve({ issues: [{ message: "taken" }] }))) } };
    const input = await startEdit([{ ...columns[0], validate: schema }] as unknown as typeof columns, (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-11-28{Enter}");
    await expect.poll(() => inputOf()?.readOnly).toBe(true);
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(editor).toBeNull();
    resolvers[0]!();
    await expect.poll(inputOf).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(inputOf());
    expect(inputOf()?.value).toBe("2026-11-28");
    await userEvent.keyboard("{Escape}");
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("opens the popup again but leaves the focus on a button outside the grid that the user moved to before a validation rejects", async () => {
    const resolvers: (() => void)[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<{ issues: { message: string }[] }>((resolve) => resolvers.push(() => resolve({ issues: [{ message: "taken" }] }))) } };
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "outside";
    try {
      await render(
        <StrictMode>
          <DataGrid defaultData={[{ id: "r0", joined: "2026-11-27" }]} columns={[{ ...columns[0], validate: schema }] as unknown as typeof columns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />
        </StrictMode>,
      );
      await userEvent.click(cellOf());
      await userEvent.keyboard("{Enter}");
      await expect.poll(inputOf).not.toBeNull();
      inputOf()!.select();
      await userEvent.keyboard("2026-11-28{Enter}");
      await expect.poll(() => inputOf()?.readOnly).toBe(true);
      await userEvent.click(outside);
      await expect.poll(editor).toBeNull();
      resolvers[0]!();
      await expect.poll(inputOf).not.toBeNull();
      // Base UI moves the open focus in a microtask and a frame, so the check waits past both
      for (let i = 0; i < 5; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
      // WebKit, like Safari, does not focus a pressed button, so the focus stays on the page; the grid must not take it
      expect(document.activeElement).toBe(focusesButtonsAndLinks ? outside : document.body);
    } finally {
      outside.remove();
    }
  });

  it("closes on Escape while an async validation is pending and writes nothing", async () => {
    const changes: (readonly Row[])[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<never>(() => {}) } };
    const input = await startEdit([{ ...columns[0], validate: schema }] as unknown as typeof columns, (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-11-28{Enter}");
    await expect.poll(() => inputOf()?.readOnly).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });
});

describe("date calendar locale", () => {
  it("names the month and the weekdays in the grid locale and starts the week on Monday in de-DE", async () => {
    await render(<DataGrid locale="de-DE" labels={{ grid: { calendarNextMonth: "Nächster Monat" } }} defaultData={[{ id: "r0", joined: "2026-12-01" }]} columns={columns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector('[role="grid"][aria-label="Dezember 2026"]')).not.toBeNull();
    expect(document.querySelector("th[aria-label]")?.getAttribute("aria-label")).toBe("Montag");
    expect(document.querySelector('button[aria-label="Nächster Monat"]')).not.toBeNull();
  });
});
