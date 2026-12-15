import { page, server, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridKeybindingsDialog } from "@/registry/default/blocks/data-grid-keybindings/keybindings-dialog";
import type { ReactNode } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InstallCommand } from "@/components/install-command";
import { ScrollTable } from "@/components/scroll-table";
import "@/app/global.css";
import { pointerMovesCarryMovement } from "@/registry/default/blocks/data-grid/test/engine.test-helper";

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

/** Throws when a queried element is missing, so the test fails with its name. */
function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`missing ${what}`);
  return value;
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
  await expect.poll(() => [fade(scroller, start) < 1, fade(scroller, end) > 1]).toEqual([true, true]);
  // Scroll again on each poll: the content can still grow after the first layout.
  await expect
    .poll(() => {
      if (axis === "y") scroller.scrollTop = scroller.scrollHeight;
      else scroller.scrollLeft = scroller.scrollWidth;
      return [fade(scroller, start) > 1, fade(scroller, end) < 1];
    })
    .toEqual([true, true]);
}

async function expectAxeClean() {
  // region is a page rule; the test renders bare components outside any landmark.
  // A popup mid open animation fails color-contrast; scroll-driven animations never finish, so only time-based ones are awaited.
  await Promise.allSettled(document.getAnimations().filter((animation) => animation.timeline === document.timeline).map((animation) => animation.finished));
  const { violations } = await axe.run(document.body, { rules: { region: { enabled: false } } });
  expect(violations.map((v) => v.id)).toEqual([]);
}

const scrollTimelines = CSS.supports("animation-timeline: scroll()");

describe("scroll-fade on scroll areas", () => {
  // Firefox has no scroll-driven animations, so the CSS draws no fade there
  it.skipIf(!scrollTimelines)("a dropdown menu with many items fades its scroller and keeps the popup's ring and background unmasked", async () => {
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
    const popup = required(document.querySelector('[data-slot="dropdown-menu-content"]'), "menu popup");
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

  const longItems = Array.from({ length: 80 }, (_, i) => `Item ${i}`);
  const longMenus: { name: string; ui: () => ReactNode; open: () => Promise<void>; role: "menu" | "listbox"; tabFromScroller?: "leaves" | "stays" }[] = [
    {
      name: "dropdown menu",
      ui: () => (
        <DropdownMenu>
          <DropdownMenuTrigger>Open</DropdownMenuTrigger>
          <DropdownMenuContent>
            {longItems.map((item) => (
              <DropdownMenuItem key={item}>{item}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
      open: () => userEvent.click(page.getByRole("button", { name: "Open" })),
      role: "menu",
      tabFromScroller: "leaves",
    },
    {
      name: "context menu",
      ui: () => (
        <ContextMenu>
          <ContextMenuTrigger className="block h-20 w-40">Area</ContextMenuTrigger>
          <ContextMenuContent>
            {longItems.map((item) => (
              <ContextMenuItem key={item}>{item}</ContextMenuItem>
            ))}
          </ContextMenuContent>
        </ContextMenu>
      ),
      open: () => userEvent.click(page.getByText("Area"), { button: "right" }),
      role: "menu",
      tabFromScroller: "stays",
    },
    {
      name: "select",
      ui: () => (
        <Select>
          <SelectTrigger aria-label="Pick">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {longItems.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ),
      open: () => userEvent.click(page.getByRole("combobox", { name: "Pick" })),
      role: "listbox",
    },
  ];
  it.each(longMenus)("a long $name opened with the mouse passes axe, and End, Home and ArrowDown reach the last, first and next item", async ({ ui, open, role }) => {
    await page.viewport(800, 400);
    await render(ui());
    await open();
    await expect.element(page.getByRole(role)).toBeVisible();
    // A menu makes its overflowing scroller a Tab stop once the focus reaches the popup; axe before that reports scrollable-region-focusable.
    if (role === "menu") await expect.poll(() => scrollerIn(page.getByRole(role).element(), "y").tabIndex).toBe(0);
    await expectAxeClean();
    const scroller = scrollerIn(page.getByRole(role).element(), "y");
    await userEvent.keyboard("{End}");
    await expect.element(page.getByRole(role === "menu" ? "menuitem" : "option", { name: "Item 79" })).toHaveFocus();
    await expect.poll(() => scroller.scrollTop).toBeGreaterThanOrEqual(scroller.scrollHeight - scroller.clientHeight - 1);
    await userEvent.keyboard("{Home}");
    await expect.element(page.getByRole(role === "menu" ? "menuitem" : "option", { name: "Item 0" })).toHaveFocus();
    await expect.poll(() => scroller.scrollTop).toBe(0);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => document.activeElement?.textContent ?? "").toMatch(/^Item \d+$/);
    for (const key of ["{Shift>}{Tab}{/Shift}", "{Tab}"]) {
      await userEvent.keyboard(key);
      expect([key, document.activeElement === scroller]).toEqual([key, false]);
    }
  });

  // Playwright's WebKit mouse moves carry no movement, and the menu reads a move without one as a resting pointer
  it.skipIf(!pointerMovesCarryMovement).for(longMenus.filter((menu) => menu.role === "menu"))("a long $name opened with the mouse passes axe after the pointer leaves its items, and Tab reaches its scroller with a ring on the popup", async ({ ui, open, tabFromScroller }, { skip }) => {
    // known gap, cause not traced: in Firefox a second Tab from the scroller leaves the modal context menu
    if (server.browser === "firefox" && tabFromScroller === "stays") skip();
    await page.viewport(800, 400);
    await render(ui());
    await open();
    await expect.element(page.getByRole("menu")).toBeVisible();
    const popup = page.getByRole("menu").element();
    const scroller = scrollerIn(popup, "y");
    await userEvent.hover(page.getByRole("menuitem", { name: "Item 2" }));
    await expect.element(page.getByRole("menuitem", { name: "Item 2" })).toHaveFocus();
    await userEvent.hover(page.getByRole("menu"), { position: { x: 2, y: 2 } });
    await expect.poll(() => document.activeElement).toBe(popup);
    await expectAxeClean();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(scroller);
    expect(getComputedStyle(popup).outlineStyle).toBe("solid");
    // The modal context menu traps Tab; the dropdown lets it leave.
    await userEvent.keyboard("{Tab}");
    expect(popup.contains(document.activeElement)).toBe(tabFromScroller === "stays");
  });

  it.for(longMenus.filter((menu) => menu.role === "menu"))("a long $name opened again with the mouse after Tab and Escape focuses its popup, not its scroller", async ({ name, ui, open }, { skip }) => {
    // known gap, cause not traced: in Firefox the dropdown closed by Escape from its scroller does not open again on the next click
    if (server.browser === "firefox" && name === "dropdown menu") skip();
    await page.viewport(800, 400);
    await render(ui());
    await open();
    await expect.poll(() => document.activeElement).toBe(page.getByRole("menu").element());
    await userEvent.keyboard("{Tab}");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();
    await open();
    await expect.element(page.getByRole("menu")).toBeVisible();
    const popup = page.getByRole("menu").element();
    await expect.poll(() => document.activeElement).toBe(popup);
    expect(scrollerIn(popup, "y").tabIndex).toBe(0);
  });

  it("a short dropdown opened with the mouse keeps its scroller out of the Tab order, so Tab leaves the menu", async () => {
    await render(
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Only item</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await userEvent.click(page.getByRole("button", { name: "Open" }));
    await expect.element(page.getByRole("menu")).toBeVisible();
    const popup = page.getByRole("menu").element();
    await expect.poll(() => document.activeElement).toBe(popup);
    await userEvent.keyboard("{Tab}");
    expect(popup.contains(document.activeElement)).toBe(false);
  });

  // Firefox has no scroll-driven animations, so the CSS draws no fade there
  it.skipIf(!scrollTimelines)("the keybindings dialog fades its list and keeps the dialog surface and title unmasked", async () => {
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
    const dialog = required(document.querySelector('[role="dialog"]'), "dialog");
    expect(getComputedStyle(dialog).maskImage).toBe("none");
    const list = scrollerIn(dialog, "y");
    expect(list.contains(page.getByRole("heading", { name: "Keyboard shortcuts" }).element())).toBe(false);
    await expectEdgeFade(list, "y");
    // The mask would hide a ring on the list, so its unmasked wrapper draws the focus ring.
    for (let i = 0; i < 3 && document.activeElement !== list; i++) await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(list);
    expect(getComputedStyle(required(list.parentElement, "list wrapper")).boxShadow).not.toBe("none");
    await expectAxeClean();
  });

  // Firefox has no scroll-driven animations, so the CSS draws no fade there
  it.skipIf(!scrollTimelines)("a docs code panel fades sideways when the command overflows", async () => {
    await render(
      <div style={{ width: 220 }}>
        <InstallCommand item="data-grid" />
      </div>,
    );
    const region = page.getByRole("region", { name: "Install command" }).element();
    await expectEdgeFade(scrollerIn(region, "x"), "x");
    await expectAxeClean();
  });

  // Firefox has no scroll-driven animations, so the CSS draws no fade there
  it.skipIf(!scrollTimelines)("a docs code panel and a docs table draw the focus ring on an unmasked box around the faded scroller", async () => {
    await render(
      <div style={{ width: 220 }}>
        <InstallCommand item="data-grid" />
        <ScrollTable aria-label="Wide table">
          <tbody>
            <tr>
              <td>{"wide ".repeat(40)}</td>
            </tr>
          </tbody>
        </ScrollTable>
      </div>,
    );
    const scrollers = [page.getByRole("region", { name: "Install command" }).element(), page.getByRole("table", { name: "Wide table" }).element().parentElement];
    for (const scroller of scrollers) {
      if (!(scroller instanceof HTMLElement)) throw new Error("no scroller");
      for (let i = 0; i < 12 && document.activeElement !== scroller; i++) await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(scroller);
      expect(getComputedStyle(scroller).maskImage).not.toBe("none");
      const ringBox = ringBoxOf(scroller);
      expect(ringBox && ringBox !== scroller).toBe(true);
      expect(ringBox ? getComputedStyle(ringBox).maskImage : "missing").toBe("none");
    }
  });

  it("a fade mask applies only inside @supports (animation-timeline: scroll()), so a browser without scroll timelines shows no fade", async () => {
    await render(
      <>
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>Open</DropdownMenuTrigger>
          <DropdownMenuContent>
            {Array.from({ length: 80 }, (_, i) => (
              <DropdownMenuItem key={i}>Item {i}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div style={{ width: 220 }}>
          <InstallCommand item="data-grid" />
        </div>
      </>,
    );
    await expect.element(page.getByRole("menu")).toBeInTheDocument();
    const menu = scrollerIn(page.getByRole("menu").element(), "y");
    const code = scrollerIn(page.getByRole("region", { name: "Install command" }).element(), "x");
    expect([maskRuleGates(menu), maskRuleGates(code)]).toEqual([[true], [true]]);
  });

  // Firefox has no scroll-driven animations, so the CSS draws no fade there
  it.skipIf(!scrollTimelines)("a scroller that does not overflow shows no fade", async () => {
    await render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Only item</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await expect.element(page.getByRole("menu")).toBeInTheDocument();
    const inner = required(document.querySelector('[data-slot="dropdown-menu-content"] > div'), "menu scroller");
    expect(getComputedStyle(inner).maskImage).not.toBe("none");
    expect(fade(inner, "t")).toBe(0);
    expect(fade(inner, "b")).toBe(0);
  });

  it("the grid body fades under its edges through layers and leaves the header unmasked", async () => {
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
    const opacity = (side: Side) => layerStyle(grid, side)?.opacity;
    await expect.poll(() => opacity("bottom")).toBe("1");
    expect(opacity("top")).toBe("0");
    grid.scrollTop = grid.scrollHeight;
    await expect.poll(() => opacity("top")).toBe("1");
    await expect.poll(() => opacity("bottom")).toBe("0");
  });

  it("the grid body shadows its pinned edge and fades its open edges, without pointer events", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    grid.scrollLeft = 60;
    grid.scrollTop = 400;
    await expect.poll(() => SIDES.map((side) => paints(layerOf(grid, side)))).toEqual([true, true, true, true]);
    const background = getComputedStyle(grid).getPropertyValue("--color-background").trim();
    const color = (side: Side) => layerStyle(grid, side)?.getPropertyValue("--grid-shadow-color").trim();
    expect(layerOf(grid, "start")?.hasAttribute("data-pinned")).toBe(true);
    expect(color("start")).not.toBe(background);
    for (const side of ["end", "top", "bottom"] as const) expect([side, color(side)]).toEqual([side, background]);
    for (const side of SIDES) expect([side, layerStyle(grid, side)?.pointerEvents]).toEqual([side, "none"]);
  });

  it("a grid edge paints one layer when --grid-scroll-shadow sets a color: the shadow color, never a fade beside it", async () => {
    const red = "rgb(255, 0, 0)";
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    if (!(grid instanceof HTMLElement)) throw new Error("no grid element");
    grid.style.setProperty("--grid-scroll-shadow", red);
    grid.scrollLeft = 60;
    grid.scrollTop = 400;
    // Counts every painting gradient beside the edge layers, whatever attribute it carries.
    const gradients = () =>
      [...(layerOf(grid, "end")?.parentElement?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && el.ariaHidden === "true" && paints(el) && getComputedStyle(el).backgroundImage.includes("gradient"));
    await expect.poll(() => SIDES.map((side) => paints(layerOf(grid, side)))).toEqual([true, true, true, true]);
    await Promise.allSettled(grid.getAnimations({ subtree: true }).map((animation) => animation.finished));
    expect(gradients()).toHaveLength(SIDES.length);
    expect(layerStyle(grid, "end")?.backgroundImage).toContain(red);
  });

  it("--grid-scroll-fade-color colors the grid fade and --grid-scroll-fade-size: 0px turns it off", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    if (!(grid instanceof HTMLElement)) throw new Error("no grid element");
    grid.style.setProperty("--grid-scroll-fade-color", "rgb(0, 0, 255)");
    await expect.poll(() => paints(layerOf(grid, "bottom"))).toBe(true);
    expect(layerStyle(grid, "bottom")?.backgroundImage).toContain("rgb(0, 0, 255)");
    grid.style.setProperty("--grid-scroll-fade-size", "0px");
    await expect.poll(() => paints(layerOf(grid, "bottom"))).toBe(false);
  });

  it("the grid fade stays while the keyboard moves the active cell", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    await expect.poll(() => paints(layerOf(grid, "bottom"))).toBe(true);
    await userEvent.click(page.getByRole("gridcell").nth(4));
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => grid.contains(document.activeElement)).toBe(true);
    expect(paints(layerOf(grid, "bottom"))).toBe(true);
  });

  it("the grid fade stays while a clicked cell in the last visible row holds the focus", async () => {
    await render(<PinnedGrid />);
    const grid = page.getByRole("grid").element();
    await expect.poll(() => paints(layerOf(grid, "bottom"))).toBe(true);
    const bottom = grid.getBoundingClientRect().bottom;
    const lastVisible = [...grid.querySelectorAll<HTMLElement>('[role="gridcell"]')].filter((cell) => cell.getBoundingClientRect().bottom <= bottom).at(-1);
    if (!lastVisible) throw new Error("no visible cell");
    await userEvent.click(lastVisible);
    await expect.poll(() => grid.contains(document.activeElement)).toBe(true);
    expect(paints(layerOf(grid, "bottom"))).toBe(true);
  });

  it("the edge shadows and fades render without the shadcn scroll-fade utilities", async () => {
    const { count, restore } = removeRules((rule) => rule.selectorText.includes("scroll-fade"));
    try {
      expect(count).toBeGreaterThan(0);
      await render(<PinnedGrid />);
      const grid = page.getByRole("grid").element();
      grid.scrollLeft = 60;
      await expect.poll(() => paints(layerOf(grid, "start"))).toBe(true);
      await expect.poll(() => paints(layerOf(grid, "end"))).toBe(true);
      expect(layerStyle(grid, "end")?.backgroundImage).toContain("linear-gradient");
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

const layerOf = (grid: Element, side: Side) => grid.querySelector<HTMLElement>(`[data-grid-pin-shadow="${side}"]`);

function layerStyle(grid: Element, side: Side): CSSStyleDeclaration | undefined {
  const layer = layerOf(grid, side);
  return layer ? getComputedStyle(layer) : undefined;
}

/** Whether the layer puts visible paint on screen: shown, opaque, with a non-transparent color. */
function paints(el: HTMLElement | null): boolean {
  if (!el) return false;
  const style = getComputedStyle(el);
  const color = style.getPropertyValue("--grid-shadow-color").trim();
  return style.display !== "none" && style.visibility === "visible" && style.opacity === "1" && color !== "transparent" && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
}

/** The nearest box from `el` up that paints a focus ring as a box-shadow. */
function ringBoxOf(el: HTMLElement): HTMLElement | null {
  for (let box: HTMLElement | null = el; box; box = box.parentElement) if (getComputedStyle(box).boxShadow !== "none") return box;
  return null;
}

/** One entry per style rule that sets a mask on `el`: whether an `@supports (animation-timeline: scroll())` wraps it. */
function maskRuleGates(el: Element): boolean[] {
  const gates: boolean[] = [];
  const matches = (selector: string) => {
    try {
      return el.matches(selector);
    } catch {
      return false; // a selector this engine cannot parse
    }
  };
  // Declarations after a nested rule live in a CSSNestedDeclarations that belongs to the parent selector.
  const walk = (rules: CSSRuleList, gated: boolean, parentHit: boolean) => {
    for (const rule of rules) {
      const inGate = gated || (rule instanceof CSSSupportsRule && /^\(animation-timeline:\s*scroll\(\)\)$/.test(rule.conditionText));
      if (rule instanceof CSSStyleRule) {
        const hit = matches(rule.selectorText);
        if (hit && rule.style.getPropertyValue("mask-image")) gates.push(inGate);
        walk(rule.cssRules, inGate, hit);
      } else if (rule instanceof CSSNestedDeclarations) {
        if (parentHit && rule.style.getPropertyValue("mask-image")) gates.push(inGate);
      } else if (rule instanceof CSSGroupingRule) walk(rule.cssRules, inGate, parentHit);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules, false, false);
  return gates;
}

/** Deletes matching style rules, nested ones too; returns their count and a function that puts them back. */
function removeRules(match: (rule: CSSStyleRule) => boolean): { count: number; restore: () => void } {
  const removed: { parent: CSSStyleSheet | CSSGroupingRule; index: number; text: string }[] = [];
  const walk = (parent: CSSStyleSheet | CSSGroupingRule) => {
    for (let i = parent.cssRules.length - 1; i >= 0; i--) {
      const rule = parent.cssRules.item(i);
      if (rule instanceof CSSStyleRule && match(rule)) {
        removed.push({ parent, index: i, text: rule.cssText });
        parent.deleteRule(i);
      } else if (rule instanceof CSSGroupingRule) walk(rule);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet);
  return {
    count: removed.length,
    restore: () => {
      for (const { parent, index, text } of removed.reverse()) parent.insertRule(text, index);
    },
  };
}
