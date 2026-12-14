import { userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, defineColumns, type DataGridApi } from "../data-grid";
import { GRID_ATTR } from "../data-grid-sdk";
import type { DataChange } from "../types";
import "@/app/global.css";
import { clipboardEvent } from "../test/engine.test-helper";

type Row = { id: string; name: string; note: string };
const rows = (prefix: string): Row[] => [0, 1, 2].map((i) => ({ id: `${prefix}-${i}`, name: `${prefix} ${i}`, note: "" }));
const dataTransfer = (text: string) => {
  const data = new DataTransfer();
  if (text) data.setData("text/plain", text);
  return data;
};
const spy = () => vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();

let listening = new AbortController();
afterEach(() => listening.abort());

// Real key presses: the browser fires the native clipboard events at the element its engine picks (Firefox: the selection holder or <body>).
async function renderGrids() {
  const spies = { host: spy(), sibling: spy(), nested: spy() };
  const apis: { host: DataGridApi<Row> | null } = { host: null };
  const nestedColumns = defineColumns<Row>()([{ id: "name", header: "Inner", accessorKey: "name", type: "text", width: 120 }]);
  const hostColumns = defineColumns<Row>()([
    { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
    {
      id: "note",
      header: "Note",
      accessorKey: "note",
      type: "text",
      width: 300,
      renderCell: ({ rowId }) =>
        rowId === "host-0" ? <DataGrid aria-label="Nested" data={rows("inner")} columns={nestedColumns} getRowId={(r) => r.id} className="h-[150px]" onDataChange={spies.nested} /> : null,
    },
  ]);
  const siblingColumns = defineColumns<Row>()([{ id: "name", header: "Sibling", accessorKey: "name", type: "text", width: 140 }]);
  await render(
    <div className="flex flex-col gap-2 p-2">
      <input data-testid="outside" aria-label="Outside" />
      <p data-testid="paragraph">Outside text</p>
      <DataGrid
        ref={(api) => {
          apis.host = api;
        }}
        aria-label="Host"
        data={rows("host")}
        columns={hostColumns}
        getRowId={(r) => r.id}
        rowHeight={170}
        className="h-[600px]"
        onDataChange={spies.host}
      />
      <DataGrid aria-label="Sibling" data={rows("sibling")} columns={siblingColumns} getRowId={(r) => r.id} className="h-[160px]" onDataChange={spies.sibling} />
    </div>,
  );
  await expect.poll(() => document.querySelectorAll(`[${GRID_ATTR.instance}]`).length).toBe(3);
  const cellOf = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((cell) => cell.textContent === text)!;
  const outside = document.querySelector<HTMLInputElement>('[data-testid="outside"]')!;
  // WebKit on Windows drops the data a copy handler sets from the system clipboard, so the test reads the trusted event itself.
  const copied: string[] = [];
  const pastes: { target: EventTarget | null; native: boolean }[] = [];
  listening = new AbortController();
  const { signal } = listening;
  for (const type of ["copy", "cut", "paste"]) {
    // The OS clipboard is shared with the desktop and the parallel files, so each trusted event carries test-owned data.
    window.addEventListener(type, (event) => {
      if (event.isTrusted) Object.defineProperty(event, "clipboardData", { value: dataTransfer(type === "paste" ? "Pasted" : "") });
    }, { capture: true, signal });
    window.addEventListener(type, (event) => {
      if (event.isTrusted) event.preventDefault();
    }, { signal });
  }
  for (const type of ["copy", "cut"]) {
    document.addEventListener(type, (event) => copied.push((event as ClipboardEvent).defaultPrevented ? ((event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "") : "native"), { signal });
  }
  document.addEventListener("paste", (event) => pastes.push({ target: event.target, native: !event.defaultPrevented }), { signal });
  const nameOf = (call: [readonly Row[], DataChange<Row>] | undefined, id: string) => call?.[0].find((row) => row.id === id)?.name;
  return { spies, apis, cellOf, outside, copied, pastes, nameOf };
}

describe("clipboard keys on a grid cell", () => {
  it("Ctrl+V on a clicked cell pastes once into the grid that holds the focus", async () => {
    const { spies, cellOf, nameOf } = await renderGrids();
    await userEvent.click(cellOf("host 1"));
    await userEvent.keyboard("{Control>}v{/Control}");
    await expect.poll(() => spies.host.mock.calls.length).toBe(1);
    expect({ name: nameOf(spies.host.mock.calls[0], "host-1"), sibling: spies.sibling.mock.calls.length, nested: spies.nested.mock.calls.length }).toEqual({ name: "Pasted", sibling: 0, nested: 0 });
  });

  it("Ctrl+C copies the active cell, also after the arrow keys moved it", async () => {
    const { cellOf, copied } = await renderGrids();
    await userEvent.click(cellOf("host 1"));
    await userEvent.keyboard("{Control>}c{/Control}");
    await userEvent.keyboard("{ArrowDown}{Control>}c{/Control}");
    expect(copied).toEqual(["host 1", "host 2"]);
  });

  it("Ctrl+C copies the focused cell while the text selection sits outside the grid", async () => {
    const { cellOf, copied } = await renderGrids();
    await userEvent.click(cellOf("sibling 2"));
    getSelection()!.selectAllChildren(document.querySelector('[data-testid="paragraph"]')!);
    await userEvent.keyboard("{Control>}c{/Control}");
    expect(copied).toEqual(["sibling 2"]);
  });

  it("Ctrl+X copies and clears the active cell once", async () => {
    const { spies, cellOf, copied, nameOf } = await renderGrids();
    await userEvent.click(cellOf("host 2"));
    await userEvent.keyboard("{Control>}x{/Control}");
    await expect.poll(() => spies.host.mock.calls.length).toBe(1);
    expect({ cleared: nameOf(spies.host.mock.calls[0], "host-2"), copied, sibling: spies.sibling.mock.calls.length }).toEqual({ cleared: "", copied: ["host 2"], sibling: 0 });
  });

  it("a sibling grid and a nested grid each take only their own paste", async () => {
    const { spies, cellOf, nameOf } = await renderGrids();
    await userEvent.click(cellOf("sibling 0"));
    await userEvent.keyboard("{Control>}v{/Control}");
    await expect.poll(() => spies.sibling.mock.calls.length).toBe(1);
    await userEvent.click(cellOf("inner 1"));
    await userEvent.keyboard("{Control>}v{/Control}");
    await expect.poll(() => spies.nested.mock.calls.length).toBe(1);
    expect({ sibling: nameOf(spies.sibling.mock.calls[0], "sibling-0"), nested: nameOf(spies.nested.mock.calls[0], "inner-1"), host: spies.host.mock.calls.length }).toEqual({ sibling: "Pasted", nested: "Pasted", host: 0 });
  });

  it("a paste that starts in an outer cell while the nested grid holds the focus reaches only the outer grid", async () => {
    const { spies, cellOf, nameOf } = await renderGrids();
    await userEvent.click(cellOf("host 2"));
    await userEvent.click(cellOf("inner 1"));
    cellOf("host 2").dispatchEvent(clipboardEvent("paste", dataTransfer("Synthetic"), { composed: true }));
    await expect.poll(() => spies.host.mock.calls.length).toBe(1);
    expect({ host: nameOf(spies.host.mock.calls[0], "host-2"), nested: spies.nested.mock.calls.length }).toEqual({ host: "Synthetic", nested: 0 });
  });

  it("an input outside the grid and a cell editor keep the native paste", async () => {
    const { spies, apis, cellOf, outside, pastes } = await renderGrids();
    await userEvent.click(cellOf("host 1"));
    await userEvent.click(outside);
    await userEvent.keyboard("{Control>}v{/Control}");
    await userEvent.dblClick(cellOf("host 2"));
    await expect.poll(() => apis.host!.store.getState().editing).not.toBeNull();
    const editor = document.activeElement;
    await userEvent.keyboard("{Control>}v{/Control}");
    const native = [{ target: outside, native: true }, { target: editor, native: true }];
    expect({ pastes, host: spies.host.mock.calls.length, sibling: spies.sibling.mock.calls.length }).toEqual({ pastes: native, host: 0, sibling: 0 });
  });
});
