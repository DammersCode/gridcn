import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type DataGridApi } from "../data-grid";
import { DataGridContextMenu } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { GRID_ATTR, useDataGridInstanceId } from "../data-grid-sdk";
import { closestGridRoot } from "../interaction/closest-grid-root";
import type { DataChange } from "../types";
import "@/app/global.css";
import { clipboardEvent } from "./engine.test-helper";

type Row = { id: string; name: string; note: string };

const rows = (prefix: string): Row[] => [0, 1, 2].map((i) => ({ id: `${prefix}-${i}`, name: `${prefix} ${i}`, note: `note ${i}` }));

// A detail element of the nested grid, carrying the nested grid's own instance id.
function NestedDetailFixture() {
  const instanceId = useDataGridInstanceId();
  return (
    <div {...{ [GRID_ATTR.detail]: instanceId }}>
      <input data-testid="nested-detail-input" aria-label="Nested detail input" className="w-16" />
    </div>
  );
}

const innerColumns = defineColumns<Row>()([
  { id: "inner", header: "Inner", accessorKey: "name", type: "text", width: 120 },
  { id: "extra", header: "Extra", accessorKey: "note", type: "text", width: 120, renderCell: ({ rowId }) => (rowId === "inner-0" ? <NestedDetailFixture /> : null) },
]);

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
        <div data-testid="detail-editable" aria-label="Detail editable" contentEditable suppressContentEditableWarning />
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

function rightClick(element: Element): MouseEvent {
  const rect = element.getBoundingClientRect();
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + 5, clientY: rect.top + 5 });
  element.dispatchEvent(event);
  return event;
}

/** The host changes that land before a host Delete on row 1: the events under test ran first, so any change of theirs lands before it. */
async function hostChangesBeforeDelete(hostCell: (row: number) => HTMLElement, onDataChange: ReturnType<typeof mockDataChangeFn>) {
  await userEvent.click(hostCell(1));
  await userEvent.keyboard("{Delete}");
  await expect.poll(() => onDataChange.mock.calls.length).toBeGreaterThan(0);
  expect(onDataChange.mock.lastCall![0].find((row) => row.id === "host-1")!.name).toBe("");
  return onDataChange.mock.calls.slice(0, -1);
}

describe("event ownership of a detail element and a nested grid", () => {
  it("keys from a custom widget in the detail never move, edit, or clear the host", async () => {
    const { spies, hostState, widget } = await renderHost();
    widget.focus();
    // WebKit navigates back on an unhandled Backspace and closes the test page; the window bubble runs after every grid handler.
    const blockBack = (event: KeyboardEvent) => event.key === "Backspace" && event.preventDefault();
    window.addEventListener("keydown", blockBack);
    try {
      await userEvent.keyboard("{ArrowDown}{Delete}{Backspace}{Enter}x{Control>}c{/Control}{Control>}v{/Control}{Tab}");
    } finally {
      window.removeEventListener("keydown", blockBack);
    }

    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });
    expect(hostState().editing).toBeNull();
    expect(spies.host).not.toHaveBeenCalled();
  });

  it("Delete and cut in a contenteditable in the detail never clear the host selection", async () => {
    const { spies, hostState, hostCell } = await renderHost();
    const editable = document.querySelector<HTMLElement>('[data-testid="detail-editable"]')!;
    editable.focus();
    await userEvent.keyboard("abc{ArrowDown}{Delete}{Backspace}{Enter}");
    const cut = clipboardEvent("cut", new DataTransfer());
    editable.dispatchEvent(cut);

    expect(editable.textContent).toContain("ab");
    expect(cut.clipboardData!.getData("text/plain")).toBe("");
    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });
    expect(hostState().editing).toBeNull();
    expect(await hostChangesBeforeDelete(hostCell, spies.host)).toEqual([]);
  });

  it("native clipboard events from the detail never copy or paste the host selection", async () => {
    const { spies, widget, hostCell } = await renderHost();
    const copy = clipboardEvent("copy", new DataTransfer());
    widget.dispatchEvent(copy);
    const pasted = new DataTransfer();
    pasted.setData("text/plain", "Pasted");
    widget.dispatchEvent(clipboardEvent("paste", pasted));
    const cut = clipboardEvent("cut", new DataTransfer());
    widget.dispatchEvent(cut);

    expect(copy.clipboardData!.getData("text/plain")).toBe("");
    expect(copy.defaultPrevented).toBe(false);
    expect(cut.clipboardData!.getData("text/plain")).toBe("");
    expect(cut.defaultPrevented).toBe(false);
    expect(await hostChangesBeforeDelete(hostCell, spies.host)).toEqual([]);
  });

  it("a click, double-click, or context menu in the detail keeps the host selection and opens nothing", async () => {
    const { spies, hostState, hostCell, widget } = await renderHost();
    await userEvent.click(widget);
    await userEvent.dblClick(widget);
    const menu = rightClick(widget);

    expect(menu.defaultPrevented).toBe(false);
    expect(hostState().activeCell).toEqual({ row: 1, col: 0 });
    // A host menu opened after the detail events renders after anything they started.
    rightClick(hostCell(2));
    await expect.poll(() => document.querySelectorAll('[role="menu"]').length).toBe(1);
    expect(hostState().editing).toBeNull();
    expect(spies.click).not.toHaveBeenCalled();
    expect(spies.doubleClick).not.toHaveBeenCalled();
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

  it("a touch context menu keeps its native menu in the detail and in a nested grid's detail, but not on a host cell", async () => {
    const { hostCell } = await renderHost();
    const touchMenu = () => new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch" });
    const inDetail = touchMenu();
    document.querySelector('[data-testid="detail-input"]')!.dispatchEvent(inDetail);
    const nestedInput = document.querySelector('[data-testid="nested-detail-input"]')!;
    const reachedNestedInput = vi.fn();
    nestedInput.addEventListener("contextmenu", reachedNestedInput);
    const inNestedDetail = touchMenu();
    nestedInput.dispatchEvent(inNestedDetail);
    const onHostCell = touchMenu();
    hostCell(2).dispatchEvent(onHostCell);

    expect(inDetail.defaultPrevented).toBe(false);
    expect(inNestedDetail.defaultPrevented).toBe(false);
    expect(reachedNestedInput).toHaveBeenCalledTimes(1);
    expect(onHostCell.defaultPrevented).toBe(true);
  });
});

describe("event ownership when a nested grid in a separate React root repeats the host's instance id", () => {
  it("leaves the nested grid's keys and context menu to it", async () => {
    const hostApi = { current: null as DataGridApi<Row> | null };
    const nestedApi = { current: null as DataGridApi<Row> | null };

    function SeparateRoot() {
      const ref = useRef<HTMLDivElement>(null);
      useEffect(() => {
        // a container per run: a StrictMode remount creates the second root before the first one unmounts
        const container = ref.current!.appendChild(document.createElement("div"));
        const root = createRoot(container);
        root.render(
          <DataGrid
            ref={(api) => {
              // the root a StrictMode remount replaced detaches after the new one attached
              if (api) nestedApi.current = api;
            }}
            data={rows("inner")}
            columns={innerColumns}
            getRowId={(r) => r.id}
            className="h-[140px]"
          />,
        );
        return () =>
          queueMicrotask(() => {
            root.unmount();
            container.remove();
          });
      }, []);
      return <div ref={ref} className="w-full" />;
    }

    const columns = defineColumns<Row>()([
      { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
      { id: "note", header: "Note", accessorKey: "note", type: "text", width: 320, renderCell: ({ rowId }) => (rowId === "host-0" ? <SeparateRoot /> : null) },
    ]);
    await render(
      <DataGridProvider
        ref={(api) => {
          hostApi.current = api;
        }}
        data={rows("host")}
        columns={columns}
        getRowId={(r) => r.id}
      >
        <DataGridContextMenu>
          <DataGridRoot className="h-[700px]" rowHeight={200}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridContextMenu>
      </DataGridProvider>,
    );
    await expect.poll(() => hostApi.current !== null && nestedApi.current !== null).toBe(true);
    const [hostRoot, nestedRoot] = document.querySelectorAll(`[${GRID_ATTR.instance}]`);
    nestedRoot!.setAttribute(GRID_ATTR.instance, hostRoot!.getAttribute(GRID_ATTR.instance)!);
    const hostCell = [...hostRoot!.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="name"]')].find((cell) => cell.textContent === "host 1")!;
    const nestedCell = [...nestedRoot!.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((cell) => cell.textContent === "inner 0")!;
    await userEvent.click(hostCell);
    await expect.poll(() => hostApi.current!.store.getState().activeCell).toEqual({ row: 1, col: 0 });

    await userEvent.click(nestedCell);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => nestedApi.current!.store.getState().activeCell).toEqual({ row: 1, col: 0 });
    const menu = rightClick(nestedCell);

    expect(menu.defaultPrevented).toBe(false);
    expect(hostApi.current!.store.getState().activeCell).toEqual({ row: 1, col: 0 });
    // A host menu opened after the nested event renders after anything that event started.
    rightClick(hostCell);
    await expect.poll(() => document.querySelectorAll('[role="menu"]').length).toBe(1);
    expect(hostApi.current!.store.getState().activeCell).toEqual({ row: 1, col: 0 });
  });
});
