import { cdp, page, server } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import type { StoreApi } from "zustand/vanilla";
import { DataGrid, DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "../data-grid";
import { gridAttrSelector } from "../data-grid-sdk";
import type { DataGridStoreState } from "../store";
import { StoreProbe } from "./store-probe.test-helper";
import { useDataGridPresence } from "@/registry/default/blocks/data-grid-presence/data-grid-presence";
import "@/app/global.css";

type Row = { id: string; name: string };

const rows: Row[] = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, name: i === 3 ? "needle" : `item ${i}` }));
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 }] as const);

async function setForcedColors(value: "active" | "none") {
  await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value }] });
}

afterEach(async () => {
  await setForcedColors("none");
});

async function renderGrid() {
  let api!: StoreApi<DataGridStoreState>;
  await render(
    <div style={{ height: 300 }}>
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} defaultSearchText="needle" searchMode="highlight">
        <StoreProbe onReady={(a) => (api = a)} />
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  return () => api;
}

const cell = (row: number) => document.querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${row}"] [role="gridcell"]`)!;
const present = <T,>(value: T | null): T => {
  if (value === null) throw new Error("not rendered yet");
  return value;
};
const outline = (el: Element) => {
  const style = getComputedStyle(el);
  return { style: style.outlineStyle, width: style.outlineWidth };
};

describe.skipIf(server.browser !== "chromium")("forced-colors mode", () => {
  it("shows the lines between measured rows, and none on the last row at the frame", async () => {
    await render(<DataGrid aria-label="Lines" data={rows} columns={columns} getRowId={(r) => r.id} getRowHeight={() => "auto"} />);
    await setForcedColors("active");
    const lineOf = (row: number) => getComputedStyle(cell(row)).borderBottomColor;
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "Canvas";
    const canvas = getComputedStyle(probe).color;
    probe.remove();
    await vi.waitFor(() => expect(lineOf(5)).toBe(canvas));
    expect(lineOf(4)).not.toBe(canvas);
  });

  it("outlines a cell error and a search match with different styles, and the active cell with a solid outline", async () => {
    const getApi = await renderGrid();
    await setForcedColors("active");
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);

    getApi().getState().actions.setCellErrors([{ rowId: "r1", columnId: "name", message: "Taken" }]);
    getApi().getState().actions.selectCellAt({ col: 0, row: 5 });

    await vi.waitFor(() => expect(cell(1)).toHaveAttribute("aria-invalid", "true"));
    await vi.waitFor(() => expect(cell(3)).toHaveAttribute("data-search-match"));
    const error = outline(cell(1));
    const match = outline(cell(3));
    expect(error.style).toBe("dashed");
    expect(match.style).toBe("solid");

    const ring = document.querySelector<HTMLElement>(gridAttrSelector("activeCellOverlay"))!;
    expect(outline(ring).style).toBe("solid");
    expect(parseFloat(outline(ring).width)).toBeGreaterThanOrEqual(2);
  });

  it("draws the selection range with a thick Highlight border and a remote range with a dashed one", async () => {
    let setHighlights!: ReturnType<typeof useDataGridPresence>["setPresenceHighlights"];
    let api!: StoreApi<DataGridStoreState>;
    function Grid() {
      const presence = useDataGridPresence();
      setHighlights = presence.setPresenceHighlights;
      return (
        <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} plugins={[presence.plugin]}>
          <StoreProbe onReady={(a) => (api = a)} />
          <DataGridRoot className="h-[300px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    await render(<Grid />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    api.getState().actions.selectCellAt({ col: 0, row: 1 });
    api.getState().actions.extendSelection("down");
    setHighlights([{ id: "u1", color: "#2563eb", range: { x: 0, y: 3, width: 1, height: 2 } }]);
    const range = await vi.waitFor(() => present(document.querySelector<HTMLElement>("[data-grid-selection-overlay]")));
    const remote = await vi.waitFor(() => present(document.querySelector<HTMLElement>("[data-grid-presence-overlay]")));
    expect(getComputedStyle(range).borderTopWidth).toBe("1px");
    await setForcedColors("active");
    expect({ range: getComputedStyle(range).borderTopWidth, remote: [getComputedStyle(remote).borderTopStyle, getComputedStyle(remote).borderTopWidth] }).toEqual({ range: "2px", remote: ["dashed", "2px"] });
  });

  it("draws none of the outlines without forced colors", async () => {
    const getApi = await renderGrid();
    getApi().getState().actions.setCellErrors([{ rowId: "r1", columnId: "name", message: "Taken" }]);
    await vi.waitFor(() => expect(cell(1)).toHaveAttribute("aria-invalid", "true"));
    expect(outline(cell(1)).style).toBe("none");
  });
});
