import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { gridElement, scrollByTicks, settle } from "./scroll-origin.test-helper";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

type Row = { id: string; name: string };
const rows: Row[] = Array.from({ length: 400 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}` }));
const columns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 160 }];
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function Grid({ keep, apiRef }: { keep?: number; apiRef: { current: DataGridApi<Row> | null } }) {
  return (
    <div style={{ height: 400, width: 600 }}>
      <DataGrid ref={apiRef} data={rows} columns={columns} getRowId={(r) => r.id} detailHeight={100} keepDetailsMounted={keep} detail={detailRows} renderDetail={({ rowId }) => <input aria-label={`Note ${rowId}`} defaultValue="" />} aria-label="Orders" />
    </div>
  );
}

const note = (id: string) => document.querySelector<HTMLInputElement>(`[aria-label="Note ${id}"]`);

async function openAndType(keep: number | undefined, id: string, text: string) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(<Grid keep={keep} apiRef={apiRef} />);
  await settle();
  apiRef.current!.actions.toggleDetail(id);
  await frame();
  const input = note(id)!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setValue.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return apiRef.current!;
}

describe("keepDetailsMounted", () => {
  it("loses the content of a detail that scrolled out without the prop", async () => {
    await openAndType(undefined, "r1", "draft");
    await scrollByTicks(300, 36);
    await scrollByTicks(0, 36);
    expect(note("r1")!.value).toBe("");
  });

  it("keeps the content of a detail that scrolled out", async () => {
    await openAndType(3, "r1", "draft");
    await scrollByTicks(300, 36);
    expect(note("r1")).not.toBeNull();
    expect(note("r1")!.checkVisibility()).toBe(false);
    await scrollByTicks(0, 36);
    expect(note("r1")!.value).toBe("draft");
    expect(note("r1")!.checkVisibility()).toBe(true);
  });

  it("keeps the content of a detail that closed and opens again", async () => {
    const api = await openAndType(3, "r1", "draft");
    api.actions.toggleDetail("r1");
    await frame();
    expect(note("r1")!.checkVisibility()).toBe(false);
    api.actions.toggleDetail("r1");
    await frame();
    expect(note("r1")!.value).toBe("draft");
  });

  it("drops the oldest hidden detail past the count", async () => {
    const api = await openAndType(1, "r1", "one");
    await scrollByTicks(150, 36);
    api.actions.toggleDetail("r151");
    await frame();
    await scrollByTicks(300, 36);
    expect(note("r1")).toBeNull();
    expect(note("r151")).not.toBeNull();
  });

  it("counts only the open details in aria-rowcount and leaves hidden ones out of the accessibility tree", async () => {
    await openAndType(3, "r1", "draft");
    await scrollByTicks(300, 36);
    const hiddenRow = note("r1")!.closest('[role="row"]') as HTMLElement;
    expect(getComputedStyle(hiddenRow).display).toBe("none");
    expect(gridElement().getAttribute("aria-rowcount")).toBe(String(400 + 1 + 1));
  });
});
