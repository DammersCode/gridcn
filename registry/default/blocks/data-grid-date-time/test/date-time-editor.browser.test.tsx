import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType } from "../data-grid-date-time";
import "@/app/global.css";
import { focusesButtonsAndLinks } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

type Row = { id: string; at: string | null };

const columns = defineColumns<Row>()([
  { id: "at", header: "Starts", accessorKey: "at", type: "dateTime", options: { timeZone: "Europe/Berlin" }, width: 220 },
  { id: "plain", header: "UTC", accessorKey: "at", type: "dateTime", width: 220 },
] as const);

const cellOf = (columnId = "at") => document.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]`)!;
const editor = () => document.querySelector<HTMLElement>("[data-grid-cell-editor]");
const inputOf = () => editor()?.querySelector<HTMLInputElement>("input") ?? null;

const frames = async (count: number) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

async function startRejectable(resolvers: (() => void)[], onDataChange?: (rows: readonly Row[]) => void) {
  const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<{ issues: { message: string }[] }>((resolve) => resolvers.push(() => resolve({ issues: [{ message: "taken" }] }))) } };
  const rejectable = [{ ...columns[0], validate: schema }] as unknown as typeof columns;
  await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-27T13:30:00.000Z" }]} onDataChange={onDataChange} columns={rejectable} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(inputOf).not.toBeNull();
  inputOf()!.select();
  await userEvent.keyboard("2026-11-28 09:00");
}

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

  describe("a value that the app changes while the editor is open", () => {
    async function editWhileValueChanges(before: string | null, after: string) {
      const changes: (readonly Row[])[] = [];
      const grid = (at: string | null) => <DataGrid data={[{ id: "r0", at }]} onDataChange={(rows) => changes.push(rows)} columns={columns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />;
      const screen = await render(grid(before));
      await userEvent.click(cellOf());
      await userEvent.keyboard("{Enter}");
      await expect.poll(inputOf).not.toBeNull();
      await screen.rerender(grid(after));
      await expect.poll(() => cellOf("plain").textContent).toBe("Dec 1, 2026, 8:00 AM");
      expect(inputOf()).not.toBeNull();
      return changes;
    }
    const after = "2026-12-01T08:00:00.000Z";

    for (const before of ["2026-11-27T13:30:00.000Z", null]) {
      it(`stays when an untouched draft of ${String(before)} closes with Enter`, async () => {
        const changes = await editWhileValueChanges(before, after);
        await userEvent.keyboard("{Enter}");
        await expect.poll(editor).toBeNull();
        expect(changes).toHaveLength(0);
      });

      it(`stays when an untouched draft of ${String(before)} closes with a click on another cell`, async () => {
        const changes = await editWhileValueChanges(before, after);
        await userEvent.click(cellOf("plain"));
        await expect.poll(editor).toBeNull();
        expect(changes).toHaveLength(0);
      });
    }

    it("gives way to a typed draft, as in the text editor", async () => {
      const changes = await editWhileValueChanges("2026-11-27T13:30:00.000Z", after);
      inputOf()!.select();
      await userEvent.keyboard("2026-01-01 10:00");
      await userEvent.click(cellOf("plain"));
      await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-01-01T09:00:00.000Z");
    });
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

  it("disables the calendar days outside min and max", async () => {
    const bounded = [{ ...columns[0], options: { timeZone: "Europe/Berlin", min: "2026-11-10", max: "2026-11-20" } }] as unknown as typeof columns;
    await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-15T13:30:00.000Z" }]} columns={bounded} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    const day = (iso: string) => editor()!.querySelector<HTMLButtonElement>(`[data-day="${iso}"] button`)!;
    expect(day("2026-11-09").disabled).toBe(true);
    expect(day("2026-11-21").disabled).toBe(true);
    expect(day("2026-11-10").disabled).toBe(false);
    expect(day("2026-11-20").disabled).toBe(false);
  });

  it("opens the editor on a bad time zone with an instant bound", async () => {
    const bad = [{ ...columns[0], options: { timeZone: "Not/AZone", min: "2026-01-01T00:00Z" } }] as unknown as typeof columns;
    await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-15T13:30:00.000Z" }]} columns={bad} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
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

  it("a touch tap on a day replaces the day of the draft, keeps the focus in the input, and does not commit", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    const day = editor()!.querySelector<HTMLElement>('[data-day="2026-11-15"] button')!;
    const box = day.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    day.dispatchEvent(new PointerEvent("pointerdown", init));
    day.dispatchEvent(new PointerEvent("pointerup", init));
    day.click();
    await expect.poll(() => input.value).toBe("2026-11-15 14:30");
    expect(document.activeElement).toBe(input);
    expect(editor()).not.toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("aligns the shown value to the end edge, the left, in a right-to-left page", async () => {
    document.documentElement.dir = "rtl";
    try {
      await startEdit("2026-11-27T13:30:00.000Z");
      const trigger = cellOf().querySelector<HTMLElement>(".truncate")!;
      expect(getComputedStyle(trigger).textAlign).toBe("end");
      const text = document.createRange();
      text.selectNodeContents(trigger);
      expect(text.getBoundingClientRect().left - trigger.getBoundingClientRect().left).toBeLessThan(2);
      await userEvent.keyboard("{Escape}");
    } finally {
      document.documentElement.dir = "";
    }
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

  it("discards the draft on Escape", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-01-01 10:00{Escape}");
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("commits a picked day on a click on another cell, which takes the focus", async () => {
    const changes: (readonly Row[])[] = [];
    await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    await userEvent.click(editor()!.querySelector<HTMLElement>('[data-day="2026-11-15"] button')!);
    await userEvent.click(cellOf("plain"));
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-11-15T13:30:00.000Z");
    await expect.poll(editor).toBeNull();
    await expect.poll(() => document.activeElement).toBe(cellOf("plain"));
  });

  it("commits a typed draft on a click on the header", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-01-01 10:00");
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-01-01T09:00:00.000Z");
    await expect.poll(editor).toBeNull();
  });

  it("commits on a click outside the grid and leaves the focus on the clicked control", async () => {
    const changes: (readonly Row[])[] = [];
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "outside";
    outside.style.cssText = "position:fixed;left:0;bottom:0;z-index:9999";
    try {
      const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
      input.select();
      await userEvent.keyboard("2026-01-01 10:00");
      await userEvent.click(outside);
      await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-01-01T09:00:00.000Z");
      await expect.poll(editor).toBeNull();
      // WebKit, like Safari, does not focus a pressed button, so the focus stays on the page; the grid must not take it
      expect(document.activeElement).toBe(focusesButtonsAndLinks ? outside : document.body);
    } finally {
      outside.remove();
    }
  });

  it("keeps the old value when a click outside closes a draft that does not parse", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("next Friday");
    await userEvent.click(cellOf("plain"));
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
    expect(cellOf().textContent).toBe("Nov 27, 2026, 2:30 PM");
  });

  it("commits a picked day on a touch tap on another cell", async () => {
    const changes: (readonly Row[])[] = [];
    await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    await userEvent.click(editor()!.querySelector<HTMLElement>('[data-day="2026-11-15"] button')!);
    const target = cellOf("plain");
    const box = target.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 9, isPrimary: true, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    target.dispatchEvent(new PointerEvent("pointerdown", init));
    target.dispatchEvent(new PointerEvent("pointerup", init));
    // the compatibility mouse events of a tap, which Base UI reads as the outside press
    target.dispatchEvent(new MouseEvent("mousedown", init));
    target.dispatchEvent(new MouseEvent("mouseup", init));
    target.dispatchEvent(new MouseEvent("click", init));
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-11-15T13:30:00.000Z");
    await expect.poll(editor).toBeNull();
  });

  it("announces a draft that does not parse with a message linked to the input, and clears it on typing", async () => {
    const input = await startEdit("2026-11-27T13:30:00.000Z");
    input.select();
    await userEvent.keyboard("next Friday{Enter}");
    const message = editor()?.querySelector<HTMLElement>('[role="alert"]');
    expect(message?.textContent).toBe("Not a valid date and time");
    expect(input.getAttribute("aria-describedby")).toBe(message?.id);
    await userEvent.keyboard("x");
    expect(editor()?.querySelector('[role="alert"]')).toBeNull();
    expect(input.hasAttribute("aria-describedby")).toBe(false);
  });

  it("shows the invalid message of the column labels", async () => {
    const labelled = defineColumns<Row>()([{ id: "at", header: "Starts", accessorKey: "at", type: "dateTime", options: { labels: { invalid: "Kein Datum" } }, width: 220 }] as const);
    await render(<DataGrid defaultData={[{ id: "r0", at: null }]} columns={labelled} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
    await userEvent.keyboard("soon{Enter}");
    expect(editor()?.querySelector('[role="alert"]')?.textContent).toBe("Kein Datum");
  });

  it("keeps Tab and Shift+Tab inside the editor, wrapping at both ends", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar'] button")).not.toBeNull();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(editor()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(input);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(input);
    expect(editor()).not.toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("while an async validation is pending, ignores a day pick, closes on Escape, and writes nothing", async () => {
    const changes: (readonly Row[])[] = [];
    const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<never>(() => {}) } };
    const pendingColumns = [{ ...columns[0], validate: schema }] as unknown as typeof columns;
    await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-27T13:30:00.000Z" }]} onDataChange={(rows) => changes.push(rows)} columns={pendingColumns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
    inputOf()!.select();
    await userEvent.keyboard("2026-11-28 09:00{Enter}");
    await expect.poll(() => inputOf()?.readOnly).toBe(true);
    await expect.poll(() => editor()?.querySelector("[data-slot='calendar']")).not.toBeNull();
    await userEvent.click(editor()!.querySelector<HTMLElement>('[data-day="2026-11-15"] button')!);
    expect(inputOf()?.value).toBe("2026-11-28 09:00");
    await userEvent.keyboard("{Escape}");
    await expect.poll(editor).toBeNull();
    expect(changes).toHaveLength(0);
  });

  it("hides the popup on a click outside during an async validation and shows it again with the draft and the focus on a rejection", async () => {
    const resolvers: (() => void)[] = [];
    const changes: (readonly Row[])[] = [];
    await startRejectable(resolvers, (rows) => changes.push(rows));
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(editor).toBeNull();
    resolvers[0]!();
    await expect.poll(inputOf).not.toBeNull();
    await frames(5);
    expect(inputOf()?.value).toBe("2026-11-28 09:00");
    expect(document.activeElement).toBe(inputOf());
    expect(changes).toHaveLength(0);
  });

  it("takes the focus from a treegrid element on a rejection, as from a grid", async () => {
    const resolvers: (() => void)[] = [];
    await startRejectable(resolvers);
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(editor).toBeNull();
    // a grouped or tree grid carries this role
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    grid.setAttribute("role", "treegrid");
    grid.focus();
    resolvers[0]!();
    await expect.poll(inputOf).not.toBeNull();
    await frames(5);
    expect(document.activeElement).toBe(inputOf());
  });

  it("shows the popup again on a rejection but leaves the focus on a control the user moved to", async () => {
    const resolvers: (() => void)[] = [];
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "outside";
    outside.style.cssText = "position:fixed;left:0;bottom:0;z-index:9999";
    try {
      await startRejectable(resolvers);
      await userEvent.click(outside);
      await expect.poll(editor).toBeNull();
      resolvers[0]!();
      await expect.poll(inputOf).not.toBeNull();
      await frames(5);
      // WebKit, like Safari, does not focus a pressed button, so the focus stays on the page; the grid must not take it
      expect(document.activeElement).toBe(focusesButtonsAndLinks ? outside : document.body);
    } finally {
      outside.remove();
    }
  });

  it("keeps the popup and the focus in it when a sync validation rejects on a click on the header", async () => {
    const changes: (readonly Row[])[] = [];
    const rejecting = [{ ...columns[0], validate: (value: string | null) => (value === "2026-11-28T08:00:00.000Z" ? "taken" : null) }] as unknown as typeof columns;
    await render(<DataGrid defaultData={[{ id: "r0", at: "2026-11-27T13:30:00.000Z" }]} onDataChange={(rows) => changes.push(rows)} columns={rejecting} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
    inputOf()!.select();
    await userEvent.keyboard("2026-11-28 09:00");
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await frames(10);
    await expect.poll(inputOf).not.toBeNull();
    expect(inputOf()?.value).toBe("2026-11-28 09:00");
    expect(document.activeElement).toBe(inputOf());
    expect(changes).toHaveLength(0);
  });

  it("ends the edit without a write when the grid turns read-only", async () => {
    const changes: (readonly Row[])[] = [];
    const grid = (readOnly: boolean) => <DataGrid defaultData={[{ id: "r0", at: "2026-11-27T13:30:00.000Z" }]} onDataChange={(rows) => changes.push(rows)} readOnly={readOnly} columns={columns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />;
    const screen = await render(grid(false));
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(inputOf).not.toBeNull();
    inputOf()!.select();
    await userEvent.keyboard("2026-11-28 09:00");
    await screen.rerender(grid(true));
    await expect.poll(editor).toBeNull();
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    expect(changes).toHaveLength(0);
    expect(cellOf().textContent).toBe("Nov 27, 2026, 2:30 PM");
  });

  it("leaves Enter and Escape of an IME composition to the composition", async () => {
    const changes: (readonly Row[])[] = [];
    const input = await startEdit("2026-11-27T13:30:00.000Z", (rows) => changes.push(rows));
    input.select();
    await userEvent.keyboard("2026-01-01 10:00");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
    for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(inputOf()).toBe(input);
    expect(changes).toHaveLength(0);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.at).toBe("2026-01-01T09:00:00.000Z");
  });
});

describe("dateTime calendar locale", () => {
  it("names the month and the weekdays in the grid locale and starts the week on Monday in de-DE", async () => {
    await render(<DataGrid locale="de-DE" labels={{ grid: { calendarNextMonth: "Nächster Monat" } }} defaultData={[{ id: "r0", at: "2026-12-01T12:00:00.000Z" }]} columns={columns} cellTypes={{ dateTime: dateTimeCellType }} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector('[role="grid"][aria-label="Dezember 2026"]')).not.toBeNull();
    expect(document.querySelector("th[aria-label]")?.getAttribute("aria-label")).toBe("Montag");
    expect(document.querySelector('button[aria-label="Nächster Monat"]')).not.toBeNull();
  });
});
