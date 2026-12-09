import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridKeybindingsDialog } from "@/registry/default/blocks/data-grid-keybindings/keybindings-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InstallCommand } from "@/components/install-command";
import "@/app/global.css";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 }] as const);
const rows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `Name ${i}` }));

/** The px size of one edge fade; a percentage resolves against a 400px box, so only zero versus non-zero is meaningful. */
function fade(el: Element, edge: "t" | "b" | "s" | "e"): number {
  const box = document.createElement("div");
  box.style.cssText = "position:absolute;height:400px;width:0;visibility:hidden";
  const probe = document.createElement("div");
  probe.style.height = getComputedStyle(el).getPropertyValue(`--scroll-fade-${edge}`).trim();
  box.append(probe);
  document.body.append(box);
  const size = probe.getBoundingClientRect().height;
  box.remove();
  return size;
}

/** The element inside `root` (or `root`) that scrolls on `axis`. */
function scrollerIn(root: Element, axis: "x" | "y"): HTMLElement {
  const candidates = [root, ...root.querySelectorAll("*")].filter((el): el is HTMLElement => el instanceof HTMLElement);
  const found = candidates.find((el) => {
    const style = getComputedStyle(el);
    return axis === "y" ? /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight : /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
  });
  if (!found) throw new Error(`no ${axis} scroller in ${root.outerHTML.slice(0, 120)}`);
  return found;
}

/** Crisp at the start edge, faded at the end edge; swapped once scrolled to the end. */
async function expectEdgeFade(scroller: HTMLElement, axis: "x" | "y") {
  const [start, end] = axis === "y" ? (["t", "b"] as const) : (["s", "e"] as const);
  expect(fade(scroller, start)).toBeLessThan(1);
  expect(fade(scroller, end)).toBeGreaterThan(1);
  if (axis === "y") scroller.scrollTop = scroller.scrollHeight;
  else scroller.scrollLeft = scroller.scrollWidth;
  await expect.poll(() => fade(scroller, end)).toBeLessThan(1);
  expect(fade(scroller, start)).toBeGreaterThan(1);
}

async function expectAxeClean() {
  // region is a page rule; the test renders bare components outside any landmark.
  const { violations } = await axe.run(document.body, { rules: { region: { enabled: false } } });
  expect(violations.map((v) => v.id)).toEqual([]);
}

describe("scroll-fade on scroll areas", () => {
  it("a dropdown menu with many items fades its scroller and keeps the popup's ring and background unmasked", async () => {
    await render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          {Array.from({ length: 80 }, (_, i) => (
            <DropdownMenuItem key={i}>Item {i}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    page.getByRole("button", { name: "Open" }).element().focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menu")).toBeInTheDocument();
    const popup = document.querySelector('[data-slot="dropdown-menu-content"]')!;
    expect(getComputedStyle(popup).maskImage).toBe("none");
    const scroller = scrollerIn(popup, "y");
    await expectEdgeFade(scroller, "y");
    scroller.scrollTop = 0;
    await expect.poll(() => fade(scroller, "t")).toBeLessThan(1);
    for (let i = 0; i < 30; i++) await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: "Item 30" })).toHaveFocus();
    // The highlighted item scrolls in clear of the bottom fade.
    const item = page.getByRole("menuitem", { name: "Item 30" }).element().getBoundingClientRect();
    expect(scroller.getBoundingClientRect().bottom - item.bottom).toBeGreaterThanOrEqual(fade(scroller, "b") - 1);
    await expectAxeClean();
  });

  it("the keybindings dialog fades its list and keeps the dialog surface and title unmasked", async () => {
    await render(
      <DataGridProvider data={rows(2)} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
        <DataGridKeybindingsDialog defaultOpen />
      </DataGridProvider>,
    );
    await page.viewport(800, 500);
    await expect.element(page.getByRole("dialog")).toBeInTheDocument();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(getComputedStyle(dialog).maskImage).toBe("none");
    const list = scrollerIn(dialog, "y");
    expect(list.contains(page.getByRole("heading", { name: "Keyboard shortcuts" }).element())).toBe(false);
    await expectEdgeFade(list, "y");
    // The mask would hide a ring on the list, so its unmasked wrapper draws the focus ring.
    for (let i = 0; i < 3 && document.activeElement !== list; i++) await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(list);
    expect(getComputedStyle(list.parentElement!).boxShadow).not.toBe("none");
    await expectAxeClean();
  });

  it("a docs code panel fades sideways when the command overflows", async () => {
    await render(
      <div style={{ width: 220 }}>
        <InstallCommand item="data-grid" />
      </div>,
    );
    const region = page.getByRole("region", { name: "Install command" }).element();
    await expectEdgeFade(scrollerIn(region, "x"), "x");
    await expectAxeClean();
  });

  it("a scroller that does not overflow shows no fade", async () => {
    await render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Only item</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await expect.element(page.getByRole("menu")).toBeInTheDocument();
    const inner = document.querySelector('[data-slot="dropdown-menu-content"] > div')!;
    expect(fade(inner, "t")).toBe(0);
    expect(fade(inner, "b")).toBe(0);
  });

  it("the grid body fades under its edges through overlays and leaves the header unmasked", async () => {
    await render(
      <DataGridProvider data={rows(200)} columns={columns} getRowId={(r) => r.id}>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const grid = page.getByRole("grid").element();
    expect(getComputedStyle(grid).maskImage).toBe("none");
    const overlay = (edge: string) => grid.querySelector<HTMLElement>(`[data-grid-scroll-fade="${edge}"]`);
    const opacity = (edge: string) => (overlay(edge) ? getComputedStyle(overlay(edge)!).opacity : "missing");
    await expect.poll(() => opacity("bottom")).toBe("1");
    expect(opacity("top")).toBe("0");
    grid.scrollTop = grid.scrollHeight;
    await expect.poll(() => opacity("top")).toBe("1");
    await expect.poll(() => opacity("bottom")).toBe("0");
  });

  it("the grid body shows either the pin shadow or the fade on each edge, never both", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    grid.scrollLeft = 60;
    grid.scrollTop = 400;
    await expect.poll(() => paints(fadeOf(grid, "end"))).toBe(true);
    await expect.poll(() => paints(shadowOf(grid, "start"))).toBe(true);
    for (const side of SIDES) expect([side, paints(shadowOf(grid, side)) && paints(fadeOf(grid, side))]).toEqual([side, false]);
    // The pinned start edge keeps its shadow; the open edges fade.
    expect(paints(fadeOf(grid, "start"))).toBe(false);
    for (const side of ["end", "top", "bottom"] as const) expect([side, paints(fadeOf(grid, side))]).toEqual([side, true]);
    for (const side of SIDES) expect(fadeOf(grid, side) ? getComputedStyle(fadeOf(grid, side)!).pointerEvents : "none").toBe("none");
  });

  it("the grid fade hides while the keyboard moves the active cell, so the cell and its ring stay crisp", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    await expect.poll(() => paints(fadeOf(grid, "bottom"))).toBe(true);
    await userEvent.click(page.getByRole("gridcell").nth(4));
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => paints(fadeOf(grid, "bottom"))).toBe(false);
  });

  it("the grid fade hides while a clicked cell in the last visible row holds the focus", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    await expect.poll(() => paints(fadeOf(grid, "bottom"))).toBe(true);
    const bottom = grid.getBoundingClientRect().bottom;
    const lastVisible = [...grid.querySelectorAll<HTMLElement>('[role="gridcell"]')].filter((cell) => cell.getBoundingClientRect().bottom <= bottom).at(-1)!;
    await userEvent.click(lastVisible);
    await expect.poll(() => paints(fadeOf(grid, "bottom"))).toBe(false);
  });

  it("the pin shadows and the grid fade render without the shadcn scroll-fade utilities", async () => {
    const restore = removeRules((rule) => rule.selectorText.split(",").some((selector) => selector.trim().startsWith(".scroll-fade")));
    try {
      await render(<PinnedGrid />);
      const grid = page.getByRole("grid").element();
      grid.scrollLeft = 60;
      await expect.poll(() => paints(shadowOf(grid, "start"))).toBe(true);
      await expect.poll(() => paints(fadeOf(grid, "end"))).toBe(true);
      expect(getComputedStyle(fadeOf(grid, "end")!).backgroundImage).toContain("linear-gradient");
    } finally {
      restore();
    }
  });
});

const SIDES = ["start", "end", "top", "bottom"] as const;
type Side = (typeof SIDES)[number];
const wideColumns = defineColumns<Row>()([
  { id: "id", header: "Id", accessorKey: "id", type: "text", width: 120, pin: "start" },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 400 },
] as const);

function PinnedGrid() {
  return (
    <DataGridProvider data={rows(200)} columns={wideColumns} getRowId={(r) => r.id}>
      <DataGridRoot className="h-[300px] w-[360px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>
  );
}

const shadowOf = (grid: Element, side: Side) => grid.querySelector<HTMLElement>(`[data-grid-pin-shadow="${side}"]`);
const fadeOf = (grid: Element, side: Side) => grid.querySelector<HTMLElement>(`[data-grid-scroll-fade="${side}"]`);

/** Whether the layer puts visible paint on screen: shown, opaque, with a non-transparent color. */
function paints(el: HTMLElement | null): boolean {
  if (!el) return false;
  const style = getComputedStyle(el);
  const color = style.getPropertyValue("--grid-shadow-color").trim();
  return style.display !== "none" && style.visibility === "visible" && style.opacity === "1" && color !== "transparent" && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
}

/** Deletes matching style rules, nested ones too, and returns a function that puts them back. */
function removeRules(match: (rule: CSSStyleRule) => boolean): () => void {
  const removed: { parent: CSSStyleSheet | CSSGroupingRule; index: number; text: string }[] = [];
  const walk = (parent: CSSStyleSheet | CSSGroupingRule) => {
    for (let i = parent.cssRules.length - 1; i >= 0; i--) {
      const rule = parent.cssRules[i]!;
      if (rule instanceof CSSStyleRule && match(rule)) {
        removed.push({ parent, index: i, text: rule.cssText });
        parent.deleteRule(i);
      } else if (rule instanceof CSSGroupingRule) walk(rule);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet);
  return () => {
    for (const { parent, index, text } of removed.reverse()) parent.insertRule(text, index);
  };
}
