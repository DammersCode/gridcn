import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { scrollByTicks, settle } from "./scroll-origin.test-helper";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import { invariant } from "@/registry/default/blocks/data-grid/lib/typed";
import "@/app/global.css";

type Row = { id: string; name: string };
const rows: Row[] = Array.from({ length: 400 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}` }));
const columns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 160 }];
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const bodyOf = (id: string) => document.querySelector<HTMLElement>(`[aria-label="Body ${id}"]`)!;
function panelOf(id: string) {
  const panel = bodyOf(id).closest<HTMLElement>("[data-grid-detail-panel]");
  invariant(panel, `no detail panel for ${id}`);
  return panel;
}

function Body({ rowId }: { rowId: string }) {
  const [lines, setLines] = useState(rowId === "r1" ? 3 : 6);
  return (
    <div aria-label={`Body ${rowId}`}>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} style={{ height: 20 }}>line</div>
      ))}
      <button type="button" onClick={() => setLines((n) => n + 2)}>more {rowId}</button>
    </div>
  );
}

async function mount(detailHeight: unknown, keep?: number) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ height: 500, width: 600 }}>
      <DataGrid ref={apiRef} data={rows} columns={columns} getRowId={(r) => r.id} detailHeight={detailHeight as "auto"} keepDetailsMounted={keep} detail={detailRows} renderDetail={({ rowId }) => <Body rowId={rowId} />} />
    </div>,
  );
  await settle();
  return apiRef.current!;
}

describe("detailHeight auto", () => {
  it("sizes an open detail to its content", async () => {
    const api = await mount("auto");
    api.actions.toggleDetail("r1");
    await frame();
    await frame();
    expect(Math.round(panelOf("r1").getBoundingClientRect().height)).toBe(bodyOf("r1").offsetHeight + 1);
  });

  it("follows the content when it grows", async () => {
    const api = await mount("auto");
    api.actions.toggleDetail("r1");
    await frame();
    const before = bodyOf("r1").offsetHeight;
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "more r1")!.click();
    await frame();
    await frame();
    expect(bodyOf("r1").offsetHeight).toBe(before + 40);
    expect(Math.round(panelOf("r1").getBoundingClientRect().height)).toBe(bodyOf("r1").offsetHeight + 1);
  });

  it("keeps the measured height when the detail closes and opens again", async () => {
    const api = await mount("auto");
    api.actions.toggleDetail("r1");
    await frame();
    await frame();
    api.actions.toggleDetail("r1");
    await frame();
    api.actions.toggleDetail("r1");
    await frame();
    expect(Math.round(panelOf("r1").getBoundingClientRect().height)).toBe(bodyOf("r1").offsetHeight + 1);
  });

  it("keeps a fixed height for rows the function does not mark auto", async () => {
    const api = await mount((_: Row, i: number) => (i === 1 ? "auto" : 100));
    api.actions.toggleDetail("r2");
    await frame();
    expect(Math.round(panelOf("r2").getBoundingClientRect().height)).toBe(100);
  });

  it("keeps the measured height while a kept detail is hidden", async () => {
    const api = await mount("auto", 3);
    api.actions.toggleDetail("r1");
    await frame();
    await frame();
    const height = Math.round(panelOf("r1").getBoundingClientRect().height);
    await scrollByTicks(300, 36);
    await frame();
    expect(panelOf("r1").checkVisibility()).toBe(false);
    expect(panelOf("r1").closest<HTMLElement>("[role=row]")!.style.height).toBe(`${height}px`);
    await scrollByTicks(0, 36);
    await frame();
    expect(Math.round(panelOf("r1").getBoundingClientRect().height)).toBe(height);
  });
});
