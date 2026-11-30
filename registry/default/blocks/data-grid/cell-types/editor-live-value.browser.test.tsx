import { userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string; v: unknown };

const cellOf = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="v"]')!;
const editorOf = () => cellOf().querySelector("input, textarea") ?? document.querySelector("[data-grid-cell-editor] input, [data-grid-cell-editor] textarea");

/** Opens the editor on `before`, then the app replaces the value with `after` while the editor stays open. */
async function editWhileValueChanges(type: string, before: unknown, after: unknown) {
  const changes: (readonly Row[])[] = [];
  const columns = [{ id: "v", header: "Value", accessorKey: "v", type, width: 200 }] as unknown as ColumnDef<Row>[];
  const grid = (v: unknown) => <DataGrid data={[{ id: "r0", v }]} onDataChange={(rows) => changes.push(rows)} columns={columns} getRowId={(r) => r.id} className="h-[300px] w-[420px]" />;
  const screen = await render(grid(before));
  await userEvent.click(cellOf());
  await userEvent.keyboard("{Enter}");
  await expect.poll(editorOf).not.toBeNull();
  await screen.rerender(grid(after));
  expect(editorOf()).not.toBeNull();
  return changes;
}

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
