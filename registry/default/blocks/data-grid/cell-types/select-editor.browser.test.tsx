import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";
import { focusesButtonsAndLinks } from "../test/engine.test-helper";

type Row = { id: string; status: string };

const pendingSchema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<never>(() => {}) } };

const columns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: ["Open", "Done"] }, validate: pendingSchema as never }] as const);

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="status"]')!;

describe("select editor", () => {
  it("an open list passes axe with the region rule on, names its dialog, marks the selection, and returns focus to the cell", async () => {
    const plain = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: ["Open", "Done"] } }] as const);
    await render(
      <main>
        <DataGrid defaultData={[{ id: "r0", status: "Open" }]} columns={plain} getRowId={(r) => r.id} aria-label="Tasks" className="h-[320px] w-[420px]" />
      </main>,
    );
    await userEvent.dblClick(cellOf());
    await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
    const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}:${v.nodes.length}`)).toEqual([]);
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Status");
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe("Open");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.poll(() => document.activeElement).toBe(cellOf());
  });

  it("closes on Escape while an async validation of a pick is pending and writes nothing", async () => {
    const changes: (readonly Row[])[] = [];
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(<DataGrid ref={apiRef} defaultData={[{ id: "r0", status: "Open" }]} onDataChange={(rows) => changes.push(rows)} columns={columns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
    await userEvent.dblClick(cellOf());
    await expect.element(page.getByRole("option", { name: "Done" })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: "Done" }));
    await expect.poll(() => document.querySelector('[role="listbox"]')).toBeNull();
    const before = apiRef.current!.store.getState();
    expect(before.editing?.columnId).toBe("status");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => apiRef.current?.store.getState().editing).toBeNull();
    const after = apiRef.current!.store.getState();
    expect({ activeCell: after.activeCell, selection: after.selection.current }).toEqual({ activeCell: before.activeCell, selection: before.selection.current });
    expect(changes).toHaveLength(0);
  });

  const rejectingDone = { "~standard": { version: 1, vendor: "test", validate: async (value: unknown) => (value === "Done" ? { issues: [{ message: "taken" }] } : { value }) } };
  const rejectingColumns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: ["Open", "Done", "Later"] }, validate: rejectingDone as never }] as const);
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  };

  it("opens the list again on Enter after a rejected pick, so the next pick commits", async () => {
    const changes: (readonly Row[])[] = [];
    await render(<DataGrid defaultData={[{ id: "r0", status: "Open" }]} onDataChange={(rows) => changes.push(rows)} columns={rejectingColumns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
    await userEvent.dblClick(cellOf());
    await userEvent.click(page.getByRole("option", { name: "Done" }));
    await expect.poll(() => cellOf().textContent).toContain("taken");
    await frames(5);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    await expect.poll(() => document.activeElement).toBe(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector('[role="listbox"]')).not.toBeNull();
    await frames(5);
    expect(document.querySelector('[role="listbox"]')?.contains(document.activeElement)).toBe(true);
    await userEvent.click(page.getByRole("option", { name: "Later" }));
    await expect.poll(() => changes.at(-1)?.[0]?.status).toBe("Later");
  });

  it("ends the edit on Escape after a rejected pick and keeps the old value", async () => {
    const changes: (readonly Row[])[] = [];
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(<DataGrid ref={apiRef} defaultData={[{ id: "r0", status: "Open" }]} onDataChange={(rows) => changes.push(rows)} columns={rejectingColumns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
    await userEvent.dblClick(cellOf());
    await userEvent.click(page.getByRole("option", { name: "Done" }));
    await expect.poll(() => cellOf().textContent).toContain("taken");
    await expect.poll(() => document.activeElement).toBe(cellOf());
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => apiRef.current?.store.getState().editing).toBeNull();
    expect(cellOf().textContent).toBe("Open");
    expect(changes).toHaveLength(0);
  });

  it("keeps the list closed and the focus on a button the user moved to before a pick is rejected", async () => {
    const resolvers: (() => void)[] = [];
    const deferred = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<{ issues: { message: string }[] }>((resolve) => resolvers.push(() => resolve({ issues: [{ message: "taken" }] }))) } };
    const deferredColumns = defineColumns<Row>()([{ id: "status", header: "Status", accessorKey: "status", type: "select", width: 200, options: { choices: ["Open", "Done"] }, validate: deferred as never }] as const);
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "outside";
    try {
      await render(<DataGrid defaultData={[{ id: "r0", status: "Open" }]} columns={deferredColumns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
      await userEvent.dblClick(cellOf());
      await userEvent.click(page.getByRole("option", { name: "Done" }));
      await expect.poll(() => document.querySelector('[role="listbox"]')).toBeNull();
      await userEvent.click(outside);
      resolvers[0]!();
      await expect.poll(() => cellOf().textContent).toContain("taken");
      await frames(5);
      expect(document.querySelector('[role="listbox"]')).toBeNull();
      // WebKit, like Safari, does not focus a pressed button, so the focus stays on the page; the grid must not take it
      expect(document.activeElement).toBe(focusesButtonsAndLinks ? outside : document.body);
    } finally {
      outside.remove();
    }
  });

  it("runs an editing-scoped command on Enter after a rejected pick, and still opens the list", async () => {
    let runs = 0;
    await render(<DataGrid defaultData={[{ id: "r0", status: "Open" }]} columns={rejectingColumns} getRowId={(r) => r.id} commands={{ logKey: { run: () => void runs++, scope: "editing" } }} keymap={{ logKey: ["Enter"] }} className="h-[320px] w-[420px]" />);
    await userEvent.dblClick(cellOf());
    await userEvent.click(page.getByRole("option", { name: "Done" }));
    await expect.poll(() => cellOf().textContent).toContain("taken");
    await expect.poll(() => document.activeElement).toBe(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector('[role="listbox"]')).not.toBeNull();
    expect(runs).toBe(1);
  });

  it.each(["{Control>}{Escape}{/Control}", "{Alt>}{Escape}{/Alt}"])("ends a pending check on %s", async (chord) => {
    const apiRef: { current: DataGridApi<Row> | null } = { current: null };
    await render(<DataGrid ref={apiRef} defaultData={[{ id: "r0", status: "Open" }]} columns={columns} getRowId={(r) => r.id} className="h-[320px] w-[420px]" />);
    await userEvent.dblClick(cellOf());
    await userEvent.click(page.getByRole("option", { name: "Done" }));
    await expect.poll(() => document.querySelector('[role="listbox"]')).toBeNull();
    await expect.poll(() => document.activeElement).toBe(cellOf());
    await userEvent.keyboard(chord);
    await expect.poll(() => apiRef.current?.store.getState().editing).toBeNull();
  });
});
