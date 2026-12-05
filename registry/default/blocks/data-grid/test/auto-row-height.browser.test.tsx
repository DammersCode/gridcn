import { page } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { rowAt } from "./scroll-origin.test-helper";
import "@/app/global.css";

type Note = { id: string; text: string };
const short = "short";
const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
const notes: Note[] = [
  { id: "a", text: short },
  { id: "b", text: long },
  { id: "c", text: short },
];
const columns = [{ id: "text", header: "Text", accessorKey: "text" as const, width: 160, renderCell: ({ value }: { value: unknown }) => <div className="whitespace-normal py-1">{String(value)}</div> }];

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const heightOf = (i: number) => rowAt(i).getBoundingClientRect().height;

afterEach(() => cleanup());

describe('getRowHeight "auto"', () => {
  it("sizes each auto row to its cells and keeps a fixed row at its px", async () => {
    await render(
      <div style={{ height: 400, width: 400 }}>
        <DataGrid data={notes} columns={columns} getRowId={(r) => r.id} getRowHeight={(row) => (row.id === "c" ? 50 : "auto")} rowHeight={36} className="h-100 w-100" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.poll(() => heightOf(1)).toBeGreaterThan(100);
    await frame();
    expect(heightOf(0)).toBe(36);
    expect(heightOf(2)).toBe(50);
    // the next row starts where the measured row ends: the geometry took the measure
    expect(rowAt(2).getBoundingClientRect().top).toBeCloseTo(rowAt(1).getBoundingClientRect().bottom, 0);
  });
});
