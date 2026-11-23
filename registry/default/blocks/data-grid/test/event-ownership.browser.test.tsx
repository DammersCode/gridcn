import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type DataGridApi } from "../data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { GRID_ATTR, closestGridRoot, useDataGridInstanceId } from "../data-grid-sdk";
import type { DataChange } from "../types";
import "@/app/global.css";

type Row = { id: string; name: string; note: string };

const rows = (prefix: string): Row[] => [0, 1, 2].map((i) => ({ id: `${prefix}-${i}`, name: `${prefix} ${i}`, note: `note ${i}` }));

const innerColumns = defineColumns<Row>()([{ id: "inner", header: "Inner", accessorKey: "name", type: "text" }]);

function mockDataChangeFn() {
  return vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();
}

async function renderHost() {
  const apis = { host: null as DataGridApi<Row> | null, nested: null as DataGridApi<Row> | null };
  const spies = { host: mockDataChangeFn(), nested: mockDataChangeFn(), click: vi.fn(), doubleClick: vi.fn() };

  // Stands in for the detail panel: it carries the host's own detail attribute inside a host cell.
  function DetailFixture() {
    const instanceId = useDataGridInstanceId();
    return (
      <div {...{ [GRID_ATTR.detail]: instanceId }} className="flex flex-col gap-1">
        <div data-testid="widget" role="slider" aria-label="Widget" aria-valuenow={0} tabIndex={0}>
          widget
        </div>
        <input data-testid="detail-input" aria-label="Detail input" />
        <DataGrid
          ref={(api) => {
            apis.nested = api;
          }}
          data={rows("inner")}
          columns={innerColumns}
          getRowId={(r) => r.id}
          className="h-[140px]"
          onDataChange={spies.nested}
        />
      </div>
    );
  }

  const columns = defineColumns<Row>()([
    { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
    { id: "note", header: "Note", accessorKey: "note", type: "text", width: 320, renderCell: ({ rowId }) => (rowId === "host-0" ? <DetailFixture /> : null) },
  ]);

  await render(
    <DataGridProvider
      ref={(api) => {
        apis.host = api;
      }}
      data={rows("host")}
      columns={columns}
      getRowId={(r) => r.id}
      onDataChange={spies.host}
      onCellClick={spies.click}
      onCellDoubleClick={spies.doubleClick}
    >
      <DataGridContextMenu>
        <DataGridRoot className="h-[700px]" rowHeight={240}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridContextMenu>
    </DataGridProvider>,
  );
  await expect.poll(() => apis.host !== null && apis.nested !== null).toBe(true);
  const hostRoot = document.querySelector(`[${GRID_ATTR.instance}]`)!;
  const hostCell = (row: number) =>
    [...hostRoot.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')].find((cell) => cell.textContent === `host ${row}`)!;
  const nestedCell = (row: number) =>
    [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="inner"]')].find((cell) => cell.textContent === `inner ${row}`)!;
  const hostState = () => apis.host!.store.getState();
  const widget = document.querySelector<HTMLElement>('[data-testid="widget"]')!;
  expect(closestGridRoot(widget)).toBe(hostRoot);

  await userEvent.click(hostCell(1));
  await expect.poll(() => hostState().activeCell).toEqual({ row: 1, col: 0 });
  spies.click.mockClear();
  return { apis, spies, hostCell, nestedCell, hostState, widget };
}

function rightClick(element: Element): void {
  const rect = element.getBoundingClientRect();
  element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + 5, clientY: rect.top + 5 }));
}

describe("event ownership of a detail element and a nested grid", () => {
  it("keys from a custom widget in the detail never move, edit, or clear the host", async () => {
    const { spies, hostState, widget } = await renderHost();
    widget.focus();
    await userEvent.keyboard("{ArrowDown}{Delete}{Backspace}{Enter}x{Control>}c{/Control}{Control>}v{/Control}{Tab}");

    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });
    expect(hostState().editing).toBeNull();
    expect(spies.host).not.toHaveBeenCalled();
  });

  it("keys typed in an input in the detail stay in the input", async () => {
    const { spies, hostState } = await renderHost();
    const input = document.querySelector<HTMLInputElement>('[data-testid="detail-input"]')!;
    input.focus();
    await userEvent.keyboard("abc{ArrowDown}{Backspace}{Enter}");

    expect(input.value).toBe("ab");
    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });
    expect(hostState().editing).toBeNull();
    expect(spies.host).not.toHaveBeenCalled();
  });

  it("native clipboard events from the detail never copy or paste the host selection", async () => {
    const { spies, widget } = await renderHost();
    const copy = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    widget.dispatchEvent(copy);
    const pasted = new DataTransfer();
    pasted.setData("text/plain", "Pasted");
    widget.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: pasted }));
    await new Promise((r) => setTimeout(r, 0));

    expect(copy.clipboardData!.getData("text/plain")).toBe("");
    expect(copy.defaultPrevented).toBe(false);
    expect(spies.host).not.toHaveBeenCalled();
  });

  it("a click, double-click, or context menu in the detail keeps the host selection and opens nothing", async () => {
    const { spies, hostState, hostCell, widget } = await renderHost();
    await userEvent.click(widget);
    await userEvent.dblClick(widget);
    rightClick(widget);
    await new Promise((r) => setTimeout(r, 100));

    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });
    expect(hostState().editing).toBeNull();
    expect(spies.click).not.toHaveBeenCalled();
    expect(spies.doubleClick).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[role="menu"]').length).toBe(0);

    rightClick(hostCell(2));
    await expect.poll(() => document.querySelectorAll('[role="menu"]').length).toBe(1);
  });

  it("arrow keys in a nested grid move only its own cursor, and the host's keys work once focus returns", async () => {
    const { apis, spies, hostCell, nestedCell, hostState } = await renderHost();
    await userEvent.click(nestedCell(0));
    await expect.poll(() => apis.nested!.store.getState().activeCell).toEqual({ row: 0, col: 0 });
    await userEvent.keyboard("{ArrowDown}");

    await expect.poll(() => apis.nested!.store.getState().activeCell).toEqual({ row: 1, col: 0 });
    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });

    await userEvent.click(hostCell(1));
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => hostState().activeCell).toEqual({ row: 2, col: 0 });
    await userEvent.keyboard("{Delete}");
    expect(spies.host).toHaveBeenCalledTimes(1);
    expect(spies.nested).not.toHaveBeenCalled();
  });
});
