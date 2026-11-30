import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { z } from "zod";
import { DataGrid, textCellType, type CellEditorProps, type CellType, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; v: unknown };

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="v"]')!;
const editorOf = () => cellOf().querySelector("input, textarea") ?? document.querySelector("[data-grid-cell-editor] input, [data-grid-cell-editor] textarea");

/** Renders one cell of `type` holding `v`; `rerender` is the app writing another value. */
async function renderCell(type: string, v: unknown, column: Record<string, unknown> = {}, cellTypes?: Record<string, CellType>) {
  const changes: (readonly Row[])[] = [];
  const columns = [{ id: "v", header: "Value", accessorKey: "v", type, width: 200, ...column }] as unknown as ColumnDef<Row>[];
  const grid = (value: unknown) => <DataGrid aria-label="Values" data={[{ id: "r0", v: value }]} onDataChange={(rows) => changes.push(rows)} columns={columns} getRowId={(r) => r.id} cellTypes={cellTypes} className="h-[300px] w-[420px]" />;
  const screen = await render(grid(v));
  return { changes, rerender: (value: unknown) => screen.rerender(grid(value)) };
}

/** Opens the editor on `before`, then the app replaces the value with `after` while the editor stays open. */
async function editWhileValueChanges(type: string, before: unknown, after: unknown, column: Record<string, unknown> = {}) {
  const { changes, rerender } = await renderCell(type, before, column);
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(editorOf).not.toBeNull();
  await rerender(after);
  expect(editorOf()).not.toBeNull();
  return changes;
}

const editorClosed = () => cellOf().querySelector("input, textarea, button") === null && document.querySelector("[data-grid-cell-editor]") === null;

const close = {
  Enter: () => userEvent.keyboard("{Enter}"),
  "a click on the header": () => userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!),
};

const cases: { type: string; before: unknown; after: unknown }[] = [
  { type: "text", before: "old", after: "new" },
  { type: "text", before: "", after: "new" },
  { type: "number", before: 1, after: 2 },
  { type: "url", before: "https://a.example", after: "https://b.example" },
  { type: "longText", before: "old", after: "new" },
  { type: "longText", before: "", after: "new" },
];

describe("an untouched editor keeps a value that changed while it was open", () => {
  for (const { type, before, after } of cases) {
    for (const [how, run] of Object.entries(close)) {
      it(`${type} from ${JSON.stringify(before)} on ${how}`, async () => {
        const changes = await editWhileValueChanges(type, before, after);
        await run();
        await expect.poll(() => cellOf().querySelector("input, textarea") === null && document.querySelector("[data-grid-cell-editor]") === null).toBe(true);
        expect(changes).toHaveLength(0);
      });
    }
  }

  it("date from a day on Enter", async () => {
    const changes = await editWhileValueChanges("date", "2026-01-01", "2026-02-02");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector("[data-grid-cell-editor]")).toBeNull();
    expect(changes).toHaveLength(0);
  });
});

describe("a typed draft wins over a value that changed while the editor was open", () => {
  for (const type of ["text", "longText"]) {
    it(type, async () => {
      const changes = await editWhileValueChanges(type, "old", "new");
      (editorOf() as HTMLInputElement).select();
      await userEvent.keyboard("typed");
      await userEvent.click(document.querySelector<HTMLElement>('[role="columnheader"]')!);
      await expect.poll(() => changes.at(-1)?.[0]?.v).toBe("typed");
    });
  }
});

describe("an untouched editor on an empty cell writes nothing and runs no validation", () => {
  const validators: Record<string, unknown> = {
    "a schema": z.string(),
    "a function that throws on null": (v: unknown) => ((v as string).trim() === "" ? "required" : null),
  };
  const closes = { ...close, Tab: () => userEvent.tab() };
  for (const [name, validate] of Object.entries(validators)) {
    for (const type of ["text", "number", "url"]) {
      for (const [how, run] of Object.entries(closes)) {
        it(`${type} with ${name} on ${how}`, async () => {
          const changes = await editWhileValueChanges(type, null, null, { validate });
          await run();
          await expect.poll(editorClosed).toBe(true);
          expect(changes).toHaveLength(0);
        });
      }
    }
    for (const type of ["longText", "date"]) {
      it(`${type} with ${name} on Enter`, async () => {
        const changes = await editWhileValueChanges(type, null, null, { validate });
        await userEvent.keyboard("{Enter}");
        await expect.poll(editorClosed).toBe(true);
        expect(changes).toHaveLength(0);
      });
    }
  }
});

describe("a typed draft writes even when it reads like the opening draft", () => {
  it("number with decimals 0 writes a retyped 5 over a stored 5.4", async () => {
    const changes = await editWhileValueChanges("number", 5.4, 5.4, { options: { decimals: 0 } });
    (editorOf() as HTMLInputElement).select();
    await userEvent.keyboard("5{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.v).toBe(5);
  });

  it("type-to-replace with the opening text wins over a value that the app wrote during the edit", async () => {
    const { changes, rerender } = await renderCell("number", 5);
    await userEvent.click(cellOf());
    await userEvent.keyboard("5");
    await expect.poll(editorOf).not.toBeNull();
    await rerender(7);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => changes.at(-1)?.[0]?.v).toBe(5);
  });
});

function CommitOnlyEditor({ commit }: CellEditorProps<unknown, unknown>) {
  return <button type="button" onClick={() => commit({ dx: 0, dy: 0 })}>done</button>;
}
const commitOnlyType: CellType = { ...(textCellType as CellType), Editor: CommitOnlyEditor };

it("a custom editor that only calls commit() keeps a value that the app wrote during the edit", async () => {
  const { changes, rerender } = await renderCell("commitOnly", "old", {}, { commitOnly: commitOnlyType });
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => cellOf().querySelector("button")).not.toBeNull();
  await rerender("new");
  await userEvent.click(cellOf().querySelector("button")!);
  await expect.poll(editorClosed).toBe(true);
  expect(changes).toHaveLength(0);
  expect(cellOf().textContent).toBe("new");
});

it("a typed draft with a pending async validate writes after the answer", async () => {
  let resolve: () => void = () => {};
  const validate = { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => new Promise((done) => (resolve = () => done({ value }))) } };
  const { changes } = await renderCell("text", "old", { validate });
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(editorOf).not.toBeNull();
  (editorOf() as HTMLInputElement).select();
  await userEvent.keyboard("typed{Enter}");
  await expect.poll(() => editorOf()?.getAttribute("aria-busy")).toBe("true");
  expect(changes).toHaveLength(0);
  resolve();
  await expect.poll(() => changes.at(-1)?.[0]?.v).toBe("typed");
  await expect.poll(editorClosed).toBe(true);
});
