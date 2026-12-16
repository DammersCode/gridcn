import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridPresence } from "../data-grid-presence";
import type { ViewRangePresenceHighlight } from "../data-grid-presence";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { cellAt, expectEdgesWithin, firstRowHeight, originRebased, scrollByTicks, unionRect } from "@/registry/default/blocks/data-grid/test/scroll-origin.test-helper";
// real stylesheet so Tailwind's `grid`/color-mix()/CSS vars actually apply — paint placement is unverifiable without real layout
import "@/app/global.css";

const frames = async (count = 3) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

type Row = { id: string; name: string; email: string; age: number };

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `row-${i}`,
    name: `Person ${i}`,
    email: `person${i}@example.com`,
    age: 18 + (i % 60),
  }));
}

function makeColumns(count: number, opts?: { lastPinnedRight?: boolean; firstPinnedLeft?: boolean }) {
  const cols = Array.from({ length: count }, (_, i) => ({
    id: `c${i}`,
    header: `Col ${i}`,
    accessorFn: (r: Row) => (r.age * 31 + i) % 1000,
    type: "number" as const,
    width: 100,
  }));
  if (opts?.firstPinnedLeft) (cols[0] as { pin?: "start" | "end" }).pin = "start";
  if (opts?.lastPinnedRight) (cols[cols.length - 1] as { pin?: "start" | "end" }).pin = "end";
  return cols;
}

async function renderEngine(opts: {
  columns: ReturnType<typeof makeColumns>;
  rowCount?: number;
  width?: number;
  height?: number;
  direction?: "ltr" | "rtl";
}) {
  let setPresenceHighlights!: (h: ViewRangePresenceHighlight[]) => void;

  function Harness() {
    const { plugin, setPresenceHighlights: setHighlights } = useDataGridPresence();
    setPresenceHighlights = setHighlights;
    return (
      <DataGridProvider data={makeRows(opts.rowCount ?? 200)} columns={opts.columns} getRowId={(r) => r.id} plugins={[plugin]}>
        <DataGridRoot direction={opts.direction} className={`h-[${opts.height ?? 300}px] w-[${opts.width ?? 400}px]`}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  const utils = await render(
    <div style={{ height: opts.height ?? 300, width: opts.width ?? 400 }}>
      <Harness />
    </div>,
  );
  return { ...utils, setPresenceHighlights: (h: ViewRangePresenceHighlight[]) => setPresenceHighlights(h) };
}

describe("multiplayer presence — paint placement", () => {
  it("paints a fill+border overlay at the highlight's cell, colored via --presence-color", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([
      { id: "u1", color: "rgb(255, 0, 0)", range: { x: 0, y: 2, width: 1, height: 1 }, label: "Ada" },
    ]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull());
    await frames();

    const overlay = document.querySelector<HTMLElement>(gridAttrSelector("presenceOverlay"))!;
    expect(overlay).not.toBeNull();
    expect(getComputedStyle(overlay).getPropertyValue("--presence-color").trim()).toBe("rgb(255, 0, 0)");

    const cell = [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find(
      (c) => c.getAttribute("aria-colindex") === "1" && c.closest('[role="row"]') === document.querySelectorAll('[role="row"]')[3],
    )!;
    const overlayRect = overlay.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    expect(Math.abs(overlayRect.left - cellRect.left)).toBeLessThan(1);
    expect(Math.abs(overlayRect.top - cellRect.top)).toBeLessThan(1);
  });

  it("derives a readable chip text color from the user color", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([
      { id: "light", color: "rgb(250, 240, 120)", range: { x: 0, y: 0, width: 1, height: 1 }, label: "Light" },
      { id: "dark", color: "rgb(20, 30, 90)", range: { x: 1, y: 1, width: 1, height: 1 }, label: "Dark" },
    ]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceLabel"))).not.toBeNull());
    await frames();

    const chipText = (name: string) => {
      const chip = [...document.querySelectorAll<HTMLElement>(gridAttrSelector("presenceLabel") + " span")].find((el) => el.textContent === name)!;
      return getComputedStyle(chip).color;
    };
    expect(chipText("Light")).toMatch(/^(rgb\(0, 0, 0\)|oklch\(0 )/);
    expect(chipText("Dark")).toMatch(/^(rgb\(255, 255, 255\)|oklch\(1 )/);
  });

  it("takes the chip text color from --grid-presence-label-foreground", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    document.querySelector<HTMLElement>("[role=grid]")!.style.setProperty("--grid-presence-label-foreground", "rgb(1, 2, 3)");
    setPresenceHighlights([{ id: "u", color: "rgb(20, 30, 90)", range: { x: 0, y: 0, width: 1, height: 1 }, label: "User" }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceLabel") + " span")).not.toBeNull());
    expect(getComputedStyle(document.querySelector(gridAttrSelector("presenceLabel") + " span")!).color).toBe("rgb(1, 2, 3)");
  });

  it("paints an invalid color with the primary token", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([{ id: "u1", color: "not-a-color", range: { x: 0, y: 0, width: 1, height: 1 } }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull());
    await frames();

    const overlay = document.querySelector<HTMLElement>(gridAttrSelector("presenceOverlay"))!;
    expect(getComputedStyle(overlay).getPropertyValue("--presence-color").trim()).toBe(
      getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim(),
    );
  });

  it("splits a highlight spanning a pinned-left column + unpinned columns into 2 segments, pinned segment staying flush with the pinned cell", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(6, { firstPinnedLeft: true }), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;

    setPresenceHighlights([{ id: "u1", color: "rgb(0, 128, 0)", range: { x: 0, y: 1, width: 2, height: 1 } }]);
    await vi.waitFor(() => expect(document.querySelectorAll(gridAttrSelector("presenceOverlay")).length).toBe(2));
    await frames();

    const overlays = [...document.querySelectorAll<HTMLElement>(gridAttrSelector("presenceOverlay"))];
    expect(overlays.length).toBe(2);
    const pinnedOverlay = overlays.find((el) => el.dataset["pinned"] !== undefined)!;
    expect(pinnedOverlay).toBeDefined();

    const pinnedCell = document.querySelector<HTMLElement>(`[role="gridcell"]${gridAttrSelector("pinned", "start")}`)!;
    const cellRect = pinnedCell.getBoundingClientRect();
    let overlayRect = pinnedOverlay.getBoundingClientRect();
    expect(Math.abs(overlayRect.left - cellRect.left)).toBeLessThan(1);

    // scroll — the pinned segment must stay put (counter-offset, not track position).
    grid.scrollLeft = 300;
    grid.dispatchEvent(new Event("scroll"));
    await frames();

    const pinnedCellAfter = document.querySelector<HTMLElement>(`[role="gridcell"]${gridAttrSelector("pinned", "start")}`)!;
    const pinnedOverlayAfter = document.querySelector<HTMLElement>(gridAttrSelector("presenceOverlay") + gridAttrSelector("pinned"))!;
    overlayRect = pinnedOverlayAfter.getBoundingClientRect();
    expect(Math.abs(overlayRect.left - pinnedCellAfter.getBoundingClientRect().left)).toBeLessThan(1);
  });

  it("paints below the local active-cell ring (local focus wins) — ring renders after presence in DOM order", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const firstCell = grid.querySelector<HTMLElement>('[role="gridcell"]')!;
    await userEvent.click(firstCell);
    setPresenceHighlights([{ id: "u1", color: "rgb(255,0,0)", range: { x: 0, y: 2, width: 1, height: 1 } }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull());
    await frames();

    const overlaysContainer = document.querySelector('[role="grid"]')!;
    const presence = overlaysContainer.querySelector(gridAttrSelector("presenceOverlay"))!;
    const ring = overlaysContainer.querySelector(gridAttrSelector("activeCellOverlay"))!;
    // DOM order proxy for paint order (later siblings paint on top of earlier ones at equal stacking context).
    expect(presence.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("multiplayer presence — window-edge clamping", () => {
  it("clamps a highlight range to the currently rendered row window instead of overflowing it", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(2), rowCount: 200, height: 300 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    // a range far larger than the rendered window (rows 0..198 of 200) — virtualization only
    // mounts a small virtualized subset + overscan, so the overlay must stop at the LAST actually
    // rendered row, not paint down to row 198's would-be (unrendered) position.
    setPresenceHighlights([{ id: "u1", color: "rgb(0,0,255)", range: { x: 0, y: 0, width: 1, height: 199 } }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull());
    await frames();

    const overlay = document.querySelector<HTMLElement>(gridAttrSelector("presenceOverlay"))!;
    const renderedRows = [...document.querySelectorAll('[role="row"]')].filter((r) => r.getAttribute("aria-rowindex"));
    const lastRenderedRow = renderedRows[renderedRows.length - 1] as HTMLElement;

    const overlayRect = overlay.getBoundingClientRect();
    const lastRowRect = lastRenderedRow.getBoundingClientRect();
    // clamped overlay's bottom edge lines up with the last rendered row's bottom, not somewhere
    // far below it (which unclamped math against the full 199-row range would produce).
    expect(Math.abs(overlayRect.bottom - lastRowRect.bottom)).toBeLessThan(1);
  });

  it("renders nothing when the highlight range falls entirely outside the rendered window", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(2), rowCount: 200, height: 200 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([{ id: "u1", color: "rgb(0,0,255)", range: { x: 0, y: 150, width: 1, height: 1 } }]);
    await frames(5);

    expect(document.querySelector(gridAttrSelector("presenceOverlay"))).toBeNull();
  });
});

describe("multiplayer presence — label chip visibility", () => {
  it("shows the label chip when the range's top-left corner is on-window", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(2), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([{ id: "u1", color: "rgb(255,0,0)", range: { x: 0, y: 1, width: 1, height: 1 }, label: "Ada" }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceLabel"))).not.toBeNull());
    await frames();

    const chip = document.querySelector(gridAttrSelector("presenceLabel"));
    expect(chip).not.toBeNull();
    expect(chip!.textContent).toBe("Ada");
  });

  it("starts the chip at the range's right edge in a right-to-left grid", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20, direction: "rtl" });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([{ id: "u1", color: "rgb(255,0,0)", range: { x: 1, y: 1, width: 2, height: 1 }, label: "Ada" }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceLabel"))).not.toBeNull());
    await frames();

    const cell = [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((c) => c.getAttribute("aria-colindex") === "2" && c.closest('[role="row"]') === document.querySelectorAll('[role="row"]')[2])!;
    const chip = document.querySelector<HTMLElement>(`${gridAttrSelector("presenceLabel")} span`)!.getBoundingClientRect();
    expect(Math.abs(chip.right - cell.getBoundingClientRect().right)).toBeLessThan(1);
  });

  it("hides the label chip once the top-left corner scrolls out of the rendered window", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(2), rowCount: 200, height: 200 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;

    // range starts at row 0 (visible) but extends far past the window — top-left corner is on-window.
    setPresenceHighlights([{ id: "u1", color: "rgb(255,0,0)", range: { x: 0, y: 0, width: 1, height: 1 }, label: "Ada" }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceLabel"))).not.toBeNull());
    await frames();
    expect(document.querySelector(gridAttrSelector("presenceLabel"))).not.toBeNull();

    // scroll row 0 out of view — the corner no longer survives the clamp, chip must disappear.
    grid.scrollTop = 3000;
    grid.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceLabel"))).toBeNull());

    expect(document.querySelector(gridAttrSelector("presenceLabel"))).toBeNull();
  });

  it("omits the chip entirely when the highlight has no label", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(2), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([{ id: "u1", color: "rgb(255,0,0)", range: { x: 0, y: 1, width: 1, height: 1 } }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull());
    await frames();

    expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull();
    expect(document.querySelector(gridAttrSelector("presenceLabel"))).toBeNull();
  });
});

describe("multiplayer presence — overlapping highlights", () => {
  it("renders both highlights when two users' ranges overlap, each with its own color", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([
      { id: "u1", color: "rgb(255, 0, 0)", range: { x: 0, y: 1, width: 2, height: 2 }, label: "Ada" },
      { id: "u2", color: "rgb(0, 0, 255)", range: { x: 1, y: 2, width: 2, height: 2 }, label: "Grace" },
    ]);
    await vi.waitFor(() => expect(document.querySelectorAll(gridAttrSelector("presenceOverlay")).length).toBe(2));
    await frames();

    const overlays = [...document.querySelectorAll<HTMLElement>(gridAttrSelector("presenceOverlay"))];
    expect(overlays.length).toBe(2);
    const colors = overlays.map((el) => getComputedStyle(el).getPropertyValue("--presence-color").trim());
    expect(colors).toContain("rgb(255, 0, 0)");
    expect(colors).toContain("rgb(0, 0, 255)");

    const labels = [...document.querySelectorAll(gridAttrSelector("presenceLabel"))].map((el) => el.textContent);
    expect(labels.sort()).toEqual(["Ada", "Grace"]);
  });

  it("all presence overlays and chips are aria-hidden and pointer-events-none", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(3), rowCount: 20 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    setPresenceHighlights([{ id: "u1", color: "rgb(255,0,0)", range: { x: 0, y: 1, width: 1, height: 1 }, label: "Ada" }]);
    await vi.waitFor(() => expect(document.querySelector(gridAttrSelector("presenceOverlay"))).not.toBeNull());
    await frames();

    const nodes = [...document.querySelectorAll<HTMLElement>(`${gridAttrSelector("presenceOverlay")}, ${gridAttrSelector("presenceLabel")}`)];
    expect(nodes.length).toBeGreaterThan(0);
    nodes.forEach((el) => {
      expect(el.getAttribute("aria-hidden")).toBe("true");
      expect(el.className).toContain("pointer-events-none");
    });
  });
});

describe("multiplayer presence — after a scroll beyond the origin rebase", () => {
  it("keeps another user's selection on its cells 600 rows deep, and again back at the top", async () => {
    const { setPresenceHighlights } = await renderEngine({ columns: makeColumns(4), rowCount: 2000 });
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const rowHeight = firstRowHeight();
    const expectCovers = (firstRow: number, lastRow: number) => {
      const overlays = [...document.querySelectorAll(gridAttrSelector("presenceOverlay"))];
      expect(overlays.length).toBeGreaterThan(0);
      const cells = [];
      for (let row = firstRow; row <= lastRow; row++) cells.push(cellAt(row, "c1"), cellAt(row, "c2"));
      expectEdgesWithin(unionRect(overlays), unionRect(cells));
    };

    await scrollByTicks(600, rowHeight);
    expect(originRebased()).toBe(true);
    setPresenceHighlights([{ id: "u1", color: "rgb(255, 0, 0)", range: { x: 1, y: 602, width: 2, height: 3 }, label: "Ada" }]);
    await vi.waitFor(() => expectCovers(602, 604));

    await scrollByTicks(0, rowHeight);
    setPresenceHighlights([{ id: "u1", color: "rgb(255, 0, 0)", range: { x: 1, y: 2, width: 2, height: 3 }, label: "Ada" }]);
    await vi.waitFor(() => expectCovers(2, 4));
  });
});
