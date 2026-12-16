import { describe, expect, it, vi } from "vitest";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { flushSync } from "react-dom";
import type { ReactElement, ReactNode } from "react";
import type { ColumnDef } from "../types";
import { DataGrid } from "../data-grid";
import DataGridMasterDetailDemo from "@/registry/default/examples/data-grid-master-detail-demo";
import DataGridTreeDataDemo from "@/registry/default/examples/data-grid-tree-data-demo";
import DataGridI18nDemo from "@/registry/default/examples/data-grid-i18n-demo";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

type Row = { id: string; name: string; kind: string; size: number; owner: string };

const rows: Row[] = Array.from({ length: 200 }, (_, i) => ({ id: String(i), name: `file-${i}`, kind: i % 2 ? "File" : "Folder", size: i * 10, owner: "Ada" }));
const getRowId = (row: { id: string }) => row.id;

const nestedColumns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", width: 180 },
  { id: "size", header: "Size", accessorKey: "size", type: "number", width: 100 },
];

/** Edges of every visible header cell, body cell of the first rows, detail panel, and first data row, relative to the outer grid root. */
function sample(host: HTMLElement): string[] {
  const root = host.querySelector<HTMLElement>('[role="grid"],[role="treegrid"]')!;
  const origin = root.getBoundingClientRect();
  const edges = (el: Element) => {
    const r = el.getBoundingClientRect();
    return [r.left - origin.left, r.top - origin.top, r.width, r.height];
  };
  // The server HTML renders a wider column window than the measured grid; cells past the visible width are clipped
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.right > origin.left + root.clientLeft && r.left < origin.left + root.clientLeft + root.clientWidth;
  };
  const cells = [...root.querySelectorAll('[role="columnheader"], [role="row"][data-grid-row-index="0"] > [role="gridcell"], [role="row"][data-grid-row-index="1"] > [role="gridcell"]')].filter(visible);
  const out = cells.map((el) => `${el.getAttribute("role")}:${(el.textContent ?? "").slice(0, 12)} ${edges(el).join(",")}`);
  const panel = root.querySelector("[data-grid-detail-panel]");
  if (panel) out.push(`panel ${edges(panel).join(",")} ${(panel.textContent ?? "").slice(0, 30)}`);
  const firstRow = root.querySelector('[role="row"][data-grid-row-index="0"]');
  if (firstRow) out.push(`row0 ${edges(firstRow).join(",")}`);
  out.push(`root ${origin.width} scroll ${root.scrollWidth}x${root.scrollHeight}`);
  return out;
}

/** Same line set with every number within 1px; the measured layout rounds flex widths to whole px. */
function expectSameLayout(actual: string[], expected: string[], label: string): void {
  const split = (lines: string[]) => lines.map((line) => line.split(/[ ,]/));
  expect(actual.length, `${label}: line count`).toBe(expected.length);
  split(actual).forEach((tokens, i) => {
    const want = split(expected)[i]!;
    tokens.forEach((token, j) => {
      const a = Number(token);
      const b = Number(want[j]);
      if (Number.isFinite(a) && Number.isFinite(b) && token !== "" && want[j] !== "") expect(Math.abs(a - b), `${label}: ${actual[i]} vs ${expected[i]}`).toBeLessThan(1);
      else expect(token, `${label}: ${actual[i]} vs ${expected[i]}`).toBe(want[j]);
    });
  });
}

/** Paints the server HTML, hydrates it, and samples every frame until the layout holds; each frame must match the settled one. */
async function expectStableFirstPaint(element: ReactElement, hostStyle: string): Promise<void> {
  const host = document.createElement("div");
  host.style.cssText = hostStyle;
  host.innerHTML = renderToString(element);
  document.body.appendChild(host);
  const frames = [sample(host)];
  const onRecoverableError = vi.fn();
  // React reports a style or attribute mismatch of hydration through console.error
  const consoleError = vi.spyOn(console, "error");
  let root!: ReturnType<typeof hydrateRoot>;
  flushSync(() => {
    root = hydrateRoot(host, element, { onRecoverableError });
  });
  for (let i = 0; i < 8; i++) {
    frames.push(sample(host));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  const settled = sample(host);
  try {
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    frames.forEach((frame, i) => expectSameLayout(frame, settled, i === 0 ? "server HTML" : `frame ${i}`));
  } finally {
    consoleError.mockRestore();
    root.unmount();
    host.remove();
  }
}

const grid = (columns: readonly ColumnDef<Row, unknown>[], extra: { dir?: "rtl"; rowMarkers?: "number"; detail?: boolean; className?: string } = {}): ReactElement => (
  <div dir={extra.dir}>
    <DataGrid
      aria-label="Files"
      direction={extra.dir}
      data={rows}
      columns={columns}
      getRowId={getRowId}
      className={extra.className ?? "h-[300px]"}
      rowMarkers={extra.rowMarkers}
      {...(extra.detail && {
        detail: detailRows, renderDetail: ({ row }: { row: Row }): ReactNode => (
          <div className="p-3">
            <p>Lines of {row.name}</p>
            <DataGrid aria-label={`Lines of ${row.name}`} data={rows.slice(0, 2)} columns={nestedColumns} getRowId={getRowId} className="h-[110px]" />
          </div>
        ),
        detailHeight: 180,
        defaultDetailExpanded: { mode: "collapsed" as const, ids: ["0"] },
      })}
    />
  </div>
);

describe("server HTML and first paint match the measured grid", () => {
  it("grows one flex column in the server HTML as it does after measurement, with a marker column", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 220, flex: 1 },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 90 },
      { id: "size", header: "Size", accessorKey: "size", type: "number", width: 110 },
    ];
    await expectStableFirstPaint(grid(columns, { rowMarkers: "number" }), "width: 640px");
  });

  it("splits the space between flex columns with different bases and keeps a pinned-end column at the edge, in both directions", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 100, flex: 1 },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 150, flex: 2 },
      { id: "owner", header: "Owner", accessorKey: "owner", width: 120, pin: "start" },
      { id: "size", header: "Size", accessorKey: "size", type: "number", width: 110, pin: "end" },
    ];
    await expectStableFirstPaint(grid(columns), "width: 700px");
    await expectStableFirstPaint(grid(columns, { dir: "rtl" }), "width: 700px");
  });

  it("stops one flex column at its maxWidth and keeps a pinned-end column at the content end", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 220, flex: 1, maxWidth: 300 },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 90 },
      { id: "size", header: "Size", accessorKey: "size", type: "number", width: 110, pin: "end" },
    ];
    await expectStableFirstPaint(grid(columns), "width: 640px");
  });

  it("keeps a pinned-end column at the viewport edge when the columns overflow", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 300 },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 300 },
      { id: "size", header: "Size", accessorKey: "size", type: "number", width: 110, pin: "end" },
    ];
    await expectStableFirstPaint(grid(columns), "width: 500px");
  });

  it("grows pinned flex columns on both sides and keeps the pinned columns after them in place, in both directions", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 100, flex: 1, pin: "start" },
      { id: "owner", header: "Owner", accessorKey: "owner", width: 90, pin: "start" },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 100, flex: 2 },
      { id: "size", header: "Size", accessorKey: "size", type: "number", width: 90, pin: "end" },
      { id: "id", header: "Id", accessorKey: "id", width: 60, flex: 1, pin: "end" },
    ];
    await expectStableFirstPaint(grid(columns, { rowMarkers: "number" }), "width: 760px");
    await expectStableFirstPaint(grid(columns, { dir: "rtl" }), "width: 760px");
  });

  it("keeps the width of a grid in a shrink-to-fit parent", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 220, flex: 1 },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 90 },
    ];
    await expectStableFirstPaint(grid(columns, { className: "h-[300px] w-fit" }), "display: inline-block");
  });

  it("leaves the container layout after the mount, also while the grid has no width", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    host.style.display = "none";
    const root = hydrateRoot(host, <div />, { onRecoverableError: () => {} });
    try {
      flushSync(() => root.render(grid([{ ...nestedColumns[0]!, flex: 1 }, nestedColumns[1]!], { className: "h-[300px] w-fit" })));
      // without containment, a browser with no contain-intrinsic-inline-size can size a shrink-to-fit root and measure it
      await expect.poll(() => host.querySelector('[role="grid"]')).not.toBeNull();
      await expect.poll(() => [...host.querySelectorAll<HTMLElement>("*")].filter((el) => el.style.containerType !== "").length).toBe(0);
      // without a container, a cqi would read an outer box or the page
      expect(host.innerHTML).not.toContain("cqi");
    } finally {
      root.unmount();
      host.remove();
    }
  });

  it("shows an open detail row with its content and keeps its data row at the row height", async () => {
    const columns: readonly ColumnDef<Row, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name", width: 300 },
      { id: "kind", header: "Kind", accessorKey: "kind", width: 300 },
      { id: "size", header: "Size", accessorKey: "size", type: "number", width: 300 },
    ];
    await expectStableFirstPaint(grid(columns, { detail: true }), "width: 600px");
  });

  it("paints the tree data, master-detail, and i18n demos in their settled layout", async () => {
    await expectStableFirstPaint(<DataGridTreeDataDemo />, "width: 574px");
    await expectStableFirstPaint(<DataGridMasterDetailDemo />, "width: 574px");
    await expectStableFirstPaint(<DataGridI18nDemo />, "width: 574px");
  });
});
