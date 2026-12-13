import { StrictMode } from "react";
import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";
import { focusesButtonsAndLinks } from "../test/engine.test-helper";

type Row = { id: string; notes: string };

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="notes"]')!;
const textareaOf = () => document.querySelector<HTMLTextAreaElement>("[data-grid-cell-editor] textarea");
const frames = async (count: number) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

async function startEdit(resolvers: (() => void)[]) {
  const schema = { "~standard": { version: 1, vendor: "test", validate: () => new Promise<{ issues: { message: string }[] }>((resolve) => resolvers.push(() => resolve({ issues: [{ message: "taken" }] }))) } };
  const columns = defineColumns<Row>()([{ id: "notes", header: "Notes", accessorKey: "notes", type: "longText", width: 220, validate: schema as never }] as const);
  await render(
    <StrictMode>
      <DataGrid defaultData={[{ id: "r0", notes: "old" }]} columns={columns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />
    </StrictMode>,
  );
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(textareaOf).not.toBeNull();
  textareaOf()!.select();
  await userEvent.keyboard("new");
}

describe("longText editor", () => {
  it("replaces the value with the typed key and keeps the next keys after it", async () => {
    const changes: (readonly Row[])[] = [];
    const columns = defineColumns<Row>()([{ id: "notes", header: "Notes", accessorKey: "notes", type: "longText", width: 220 }] as const);
    await render(<DataGrid defaultData={[{ id: "r0", notes: "old" }]} onDataChange={(rows) => changes.push(rows)} columns={columns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />);
    await userEvent.click(cellOf());
    await userEvent.keyboard("n");
    await expect.poll(() => textareaOf()?.value).toBe("n");
    await userEvent.keyboard("ew");
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(() => changes.at(-1)?.[0]?.notes).toBe("new");
  });

  it("opens the popup again with the draft and the focus in it when a validation rejects after a click outside closed it", async () => {
    const resolvers: (() => void)[] = [];
    await startEdit(resolvers);
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await expect.poll(textareaOf).toBeNull();
    resolvers[0]!();
    await expect.poll(textareaOf).not.toBeNull();
    await frames(5);
    expect(textareaOf()?.value).toBe("new");
    expect(document.activeElement).toBe(textareaOf());
  });

  it("opens the popup again but leaves the focus on a button the user moved to", async () => {
    const resolvers: (() => void)[] = [];
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "outside";
    try {
      await startEdit(resolvers);
      await userEvent.click(outside);
      await expect.poll(textareaOf).toBeNull();
      resolvers[0]!();
      await expect.poll(textareaOf).not.toBeNull();
      await frames(5);
      // WebKit, like Safari, does not focus a pressed button, so the focus stays on the page; the grid must not take it
      expect(document.activeElement).toBe(focusesButtonsAndLinks ? outside : document.body);
    } finally {
      outside.remove();
    }
  });

  it("keeps the focus in the popup when a sync validation rejects on a click on the header", async () => {
    const columns = defineColumns<Row>()([{ id: "notes", header: "Notes", accessorKey: "notes", type: "longText", width: 220, validate: (value) => (value === "new" ? "taken" : null) }] as const);
    await render(
      <StrictMode>
        <DataGrid defaultData={[{ id: "r0", notes: "old" }]} columns={columns} getRowId={(r) => r.id} className="h-[420px] w-[520px]" />
      </StrictMode>,
    );
    await userEvent.click(cellOf());
    await userEvent.keyboard("{Enter}");
    await expect.poll(textareaOf).not.toBeNull();
    textareaOf()!.select();
    await userEvent.keyboard("new");
    await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
    await frames(10);
    await expect.poll(textareaOf).not.toBeNull();
    expect(textareaOf()?.value).toBe("new");
    expect(document.activeElement).toBe(textareaOf());
  });
});
