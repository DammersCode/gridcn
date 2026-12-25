import { userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { StrictMode, useState } from "react";
import { DataGrid, type ColumnDef, type ColumnInsertAt, type DataChange, type DataGridProviderProps } from "@/registry/default/blocks/data-grid/data-grid";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

type Row = { id: string } & Record<string, string>;
type Col = ColumnDef<Row, unknown>;
const col = (id: string, extra: Partial<Col> = {}): Col => ({ id, header: id, accessorKey: id, width: 120, ...extra });

const plainRows: Row[] = [{ id: "1", a: "x" }];

type Options = {
  rows?: number;
  extra?: Partial<Pick<DataGridProviderProps<Row>, "spareColumn" | "spareRow" | "rowMarkers" | "readOnly" | "keymap" | "getRowId" | "detail" | "detailHeight" | "defaultDetailExpanded" | "renderDetail" | "onCellKeyDown" | "getRowHeight">>;
  rowHeight?: number;
  /** Runs before the app adds the columns; a rejection refuses them. */
  before?: () => void | Promise<void>;
  define?: (id: string) => Col;
  first?: Col[];
  /** Whether the grid shows blank columns. */
  blank?: boolean;
};

async function mount({ rows = 3, extra = {}, before, define = col, first = [col("a"), col("b")], blank = true, rowHeight }: Options = {}) {
  const inserts: ColumnInsertAt<Row>[] = [];
  const changes: DataChange<Row>[] = [];
  let next = 0;
  let made = 0;
  function Host() {
    const [columns, setColumns] = useState<Col[]>(first);
    const [data, setData] = useState<readonly Row[]>(() => Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, a: `a${i}`, b: `b${i}` })));
    return (
      <>
        <DataGrid<Row>
          className="h-75 w-[600px]"
          aria-label="Sheet"
          rowHeight={rowHeight}
          data={data}
          columns={columns}
          spareColumn="grow"
          spareRow="grow"
          createRow={() => ({ id: `new${made++}` })}
          columnActions={{
            insert: async (at) => {
              inserts.push(at);
              await before?.();
              const added = Array.from({ length: at.count }, () => define(`n${next++}`));
              setColumns((prev) => prev.toSpliced(at.index, 0, ...added));
            },
          }}
          onDataChange={(rowsNow, change) => {
            changes.push(change);
            setData(rowsNow);
          }}
          {...extra}
        />
        <button type="button" tabIndex={-1} data-add-columns="" onClick={() => setColumns((prev) => [...prev, ...["x", "y", "z"].map((id) => col(id))])}>
          Add columns
        </button>
        <button type="button" data-after="">
          After
        </button>
      </>
    );
  }
  await render(
    <StrictMode>
      <Host />
    </StrictMode>,
  );
  await vi.waitFor(() => expect(blank ? layer() : cellOf(0, 0)).toBeTruthy());
  return { inserts, changes };
}

const grid = () => document.querySelector<HTMLElement>('[role="grid"]')!;
const layer = () => document.querySelector<HTMLElement>("[data-grid-blank-columns]")!;
const cellOf = (row: number, column: number) => document.querySelector<HTMLElement>(`[role="row"][aria-rowindex="${row + 2}"] [role="gridcell"][aria-colindex="${column + 1}"]`);
const blankCount = (columns: number) => Number(grid().getAttribute("aria-colcount")) - columns;
const rowHeight = () => document.querySelector('[data-grid-blank-line="0"]')!.getBoundingClientRect().height;
const rest = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));
/** Clicks the middle of blank column `offset` in view row `row`. */
const clickBlank = (row: number, offset: number) => userEvent.click(layer(), { position: { x: 150 * offset + 75, y: Math.round((row + 0.5) * rowHeight()) } });
const focused = (row: number, column: number) => vi.waitFor(() => expect(document.activeElement).toBe(cellOf(row, column)));

describe("the blank columns on screen", () => {
  it("start right of the last column, count in aria-colcount, and end with the header", async () => {
    await mount({ extra: { spareColumn: 2 } });
    const box = layer().getBoundingClientRect();
    expect(Math.abs(box.left - cellOf(0, 1)!.getBoundingClientRect().right)).toBeLessThan(1);
    expect([Math.round(box.width), blankCount(2)]).toEqual([300, 2]);
    const header = document.querySelector("[data-grid-blank-column-header]")!.getBoundingClientRect();
    expect([Math.round(header.left - box.left), Math.round(header.width)]).toEqual([0, 300]);
  });

  it.each([
    ["Arrow Right", "{ArrowRight}"],
    ["Tab", "{Tab}"],
  ])("%s from the last column lands on the blank column", async (_name, key) => {
    const { inserts } = await mount();
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard(key);
    await focused(0, 2);
    expect(inserts).toEqual([]);
  });

  it("Shift+Tab goes back, and Escape then Tab leaves the grid", async () => {
    await mount();
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard("{Tab}{Shift>}{Tab}{/Shift}");
    await focused(0, 1);
    await userEvent.keyboard("{Escape}{Tab}");
    await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector("[data-after]")));
  });

  it("Tab leaves a grid without blank columns, as before", async () => {
    await render(
      <>
        <DataGrid aria-label="Plain" defaultData={plainRows} columns={[col("a"), col("b")]} />
        <button type="button" data-after="" />
      </>,
    );
    await userEvent.click(cellOf(0, 0)!);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(document.querySelector("[data-after]"));
  });

  it("a click on a blank cell selects it and never writes the last column", async () => {
    const { changes, inserts } = await mount();
    await clickBlank(1, 1);
    await focused(1, 3);
    expect([changes, inserts, cellOf(1, 1)?.textContent]).toEqual([[], [], "b1"]);
  });

  it("a blank cell in a data row has the only ring", async () => {
    await mount();
    await userEvent.click(cellOf(1, 1)!);
    await vi.waitFor(() => expect(document.querySelectorAll("[data-grid-active-cell-overlay]")).toHaveLength(1));
    await clickBlank(1, 1);
    await focused(1, 3);
    expect(document.querySelectorAll("[data-grid-active-cell-overlay], [data-grid-blank-active]")).toHaveLength(1);
  });

  it("columns that arrive after a slow scroll past the last column are drawn at once", async () => {
    await mount({ first: Array.from({ length: 12 }, (_, i) => col(`c${i}`)) });
    const drawn = (column: number) => grid().querySelector(`[role="columnheader"][aria-colindex="${column + 1}"]`) !== null;
    // small steps: a fast scroll draws spare columns that hide a gap
    for (let left = 0; left <= 1200; left += 15) {
      grid().scrollLeft = left;
      await new Promise(requestAnimationFrame);
    }
    await rest();
    document.querySelector<HTMLElement>("[data-add-columns]")!.click();
    await vi.waitFor(() => expect(grid().getAttribute("aria-colcount")).toBe("25"));
    await rest();
    expect([11, 12, 13, 14].map(drawn)).toEqual([true, true, true, true]);
  });

  it("the lines of the blank rows meet the lines of the blank columns with a fractional row height", async () => {
    await mount({ rowHeight: 28.5, extra: { getRowHeight: (row) => (row.id === "r0" ? 40 : 28.5) } });
    const lines = [...document.querySelectorAll('[data-grid-blank-line="9"]')].map((line) => Math.round(line.getBoundingClientRect().bottom));
    expect(lines.length).toBeGreaterThan(1);
    expect(new Set(lines).size).toBe(1);
  });

  it("a scroll to the end adds columns once, up to 50, and a scroll back gives them back", async () => {
    await mount();
    expect(blankCount(2)).toBe(10);
    grid().scrollLeft = grid().scrollWidth;
    await vi.waitFor(() => expect(blankCount(2)).toBe(20));
    await rest();
    expect(blankCount(2)).toBe(20);
    await vi.waitFor(() => {
      grid().scrollLeft = grid().scrollWidth;
      expect(blankCount(2)).toBe(50);
    }, { timeout: 5000, interval: 100 });
    grid().scrollLeft = 0;
    await vi.waitFor(() => expect(blankCount(2)).toBe(10));
  });

  it.each([
    ["a read-only grid", { extra: { readOnly: true } }],
    ["a column pinned to the end", { first: [col("a"), col("b", { pin: "end" })] }],
  ])("%s shows none", async (_name, options) => {
    await mount({ ...options, blank: false });
    expect([cellOf(0, 1)?.textContent, layer()]).toEqual(["b0", null]);
  });
});

describe("a write into a blank column", () => {
  it('"x" asks the app for one column, writes once, and Enter moves down', async () => {
    const { inserts, changes } = await mount();
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard("{ArrowRight}x{Enter}");
    await vi.waitFor(() => expect(cellOf(0, 2)?.textContent).toBe("x"));
    expect(inserts.map(({ index, count }) => [index, count])).toEqual([[2, 1]]);
    expect(changes.map(({ source, ops }) => [source, ops.length])).toEqual([["edit", 1]]);
    await focused(1, 2);
  });

  it("in the third blank column and the second blank row creates three columns and two rows as one change", async () => {
    const { inserts, changes } = await mount({ rows: 1 });
    await clickBlank(2, 1);
    await focused(2, 3);
    await userEvent.keyboard("{ArrowRight}x{Enter}");
    await vi.waitFor(() => expect(cellOf(2, 4)?.textContent).toBe("x"));
    expect(inserts.map(({ count }) => count)).toEqual([3]);
    expect(changes.map(({ ops }) => ops.map((op) => op.type))).toEqual([["insert", "insert"]]);
  });

  it("types across: Tab after a text goes on to the next blank column, and no value is lost while the app answers", async () => {
    const { inserts } = await mount({ before: () => rest(80) as Promise<void> });
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard("{ArrowRight}one{Tab}two{Tab}three{Enter}");
    await vi.waitFor(() => expect([2, 3, 4].map((column) => cellOf(0, column)?.textContent)).toEqual(["one", "two", "three"]), { timeout: 4000 });
    expect(inserts.reduce((sum, { count }) => sum + count, 0)).toBe(3);
  });

  it("Escape and an empty text ask for nothing", async () => {
    const { inserts, changes } = await mount();
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("x{Escape}{F2}{Enter}");
    await rest(100);
    expect([inserts, changes]).toEqual([[], []]);
  });

  it("a refused column gives the text back in an open editor and changes nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { changes } = await mount({ before: () => Promise.reject(new Error("no")) });
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("x{Enter}");
    await vi.waitFor(() => expect(cellOf(0, 2)?.querySelector("input")?.value).toBe("x"));
    expect([changes, blankCount(2) > 0]).toEqual([[], true]);
  });

  it("a value that the new column refuses comes back in its editor with the message", async () => {
    const { changes } = await mount({ define: (id) => col(id, { validate: () => "Not allowed" }) });
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("x{Enter}");
    await vi.waitFor(() => expect(cellOf(0, 2)?.querySelector("input")?.value).toBe("x"));
    expect(cellOf(0, 2)?.textContent).toContain("Not allowed");
    expect(changes).toEqual([]);
  });

  it("a click on another cell commits the text and keeps the cursor there", async () => {
    await mount();
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("x");
    await userEvent.click(cellOf(2, 0)!);
    await vi.waitFor(() => expect(cellOf(0, 2)?.textContent).toBe("x"));
    await focused(2, 0);
  });
});

describe("the blank column editor keeps its text", () => {
  it("when the user clicks another cell", async () => {
    await mount();
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("abc");
    await userEvent.click(cellOf(2, 0)!);
    await vi.waitFor(() => expect(cellOf(0, 2)?.textContent).toBe("abc"));
  });

  it("while the column of the text before it arrives", async () => {
    await mount({ before: () => rest(250) as Promise<void> });
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard("{ArrowRight}one{Tab}two");
    await vi.waitFor(() => expect(cellOf(0, 2)?.textContent).toBe("one"), { timeout: 3000 });
    expect(cellOf(0, 3)?.querySelector("input")?.value).toBe("two");
  });

  it("while its own column arrives under it", async () => {
    const { changes } = await mount({ before: () => rest(250) as Promise<void> });
    await userEvent.click(cellOf(0, 1)!);
    await userEvent.keyboard("{ArrowRight}one{Enter}two");
    await vi.waitFor(() => expect(cellOf(0, 2)?.textContent).toBe("one"), { timeout: 3000 });
    await rest(150);
    await userEvent.keyboard("!{Enter}");
    await vi.waitFor(() => expect(cellOf(1, 2)?.textContent).toBe("two!"), { timeout: 3000 });
    expect(changes).toHaveLength(2);
  });

  it.each(["{Escape}", "{Enter}"])("while its own column arrives, takes clicks, and gives the focus back on %s", async (key) => {
    let answer!: () => void;
    await mount({ before: () => new Promise<void>((resolve) => (answer = resolve)) });
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("one{Enter}");
    await userEvent.keyboard("two");
    const input = document.activeElement!;
    answer();
    await vi.waitFor(() => expect(cellOf(0, 2)?.textContent).toBe("one"));
    const box = input.getBoundingClientRect();
    expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(input);
    await userEvent.keyboard(key);
    await focused(key === "{Escape}" ? 1 : 2, 2);
  });

  it("and Tab from it scrolls the next cell into view", async () => {
    await mount();
    await clickBlank(0, 1);
    await focused(0, 3);
    await userEvent.keyboard("x{Tab}");
    await vi.waitFor(() => expect(cellOf(0, 4)).toBeTruthy());
    await vi.waitFor(() => expect(cellOf(0, 4)!.getBoundingClientRect().right).toBeLessThanOrEqual(grid().getBoundingClientRect().right + 1));
  });

  it("for a copy and a paste of text inside it, which the grid leaves alone", async () => {
    const { changes, inserts } = await mount();
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("ab");
    const input = cellOf(0, 2)!.querySelector("input")!;
    for (const type of ["copy", "paste"]) {
      const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
      event.clipboardData!.setData("text/plain", "1\t2");
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    await rest(100);
    expect([changes, inserts]).toEqual([[], []]);
  });

  it("Escape, a click on another cell, then Tab moves the cell", async () => {
    await mount();
    await userEvent.click(cellOf(0, 0)!);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(cellOf(1, 0)!);
    await userEvent.keyboard("{Tab}");
    await focused(1, 1);
  });
});

const afterButton = () => document.querySelector("[data-after]");

describe("Escape then Tab leaves the grid", () => {
  it("when Tab is bound to a move", async () => {
    await mount({ extra: { keymap: { moveRight: ["ArrowRight", "Tab"] } } });
    await userEvent.click(cellOf(0, 0)!);
    await userEvent.keyboard("{Tab}");
    await focused(0, 1);
    await userEvent.keyboard("{Escape}{Tab}");
    await vi.waitFor(() => expect(document.activeElement).toBe(afterButton()));
  });

  it.each([
    ["once after a text editor", col("a"), "{Escape}"],
    ["twice after a popup editor", col("a", { type: "select", options: [{ value: "a0", label: "a0" }] }), "{Escape}{Escape}"],
  ])("with Escape %s", async (_name, first, keys) => {
    await mount({ first: [first, col("b")] });
    await userEvent.click(cellOf(0, 0)!);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(cellOf(0, 0)?.hasAttribute("data-editing")).toBe(true));
    await rest(150);
    for (const key of keys.match(/{\w+}/g) ?? []) {
      await userEvent.keyboard(key);
      await rest(150);
    }
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(document.activeElement).toBe(afterButton()));
  });

  it("when Escape closed the editor of a blank column", async () => {
    await mount();
    await clickBlank(0, 0);
    await focused(0, 2);
    await userEvent.keyboard("x{Escape}");
    await focused(0, 2);
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(document.activeElement).toBe(afterButton()));
  });
});

it("Tab at the last blank column and Shift+Tab at the first cell leave the grid", async () => {
  await mount({ extra: { spareColumn: 1 } });
  await clickBlank(0, 0);
  await focused(0, 2);
  await userEvent.keyboard("{Tab}");
  await vi.waitFor(() => expect(document.activeElement).toBe(afterButton()));
  await userEvent.click(cellOf(0, 0)!);
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await vi.waitFor(() => expect(grid().contains(document.activeElement)).toBe(false));
});

it("a refused text shows its message beside the blank editor", async () => {
  await mount({ before: () => Promise.reject(new Error("offline")) });
  await clickBlank(0, 0);
  await focused(0, 2);
  await userEvent.keyboard("x{Enter}");
  await vi.waitFor(() => expect(cellOf(0, 2)?.querySelector('[role="alert"]')?.textContent).toBeTruthy());
});

it("onCellKeyDown knows that the blank editor is open", async () => {
  const editing: boolean[] = [];
  await mount({ extra: { onCellKeyDown: (ctx) => void editing.push(ctx.editing) } });
  await clickBlank(0, 0);
  await focused(0, 2);
  await userEvent.keyboard("xy");
  expect(editing).toEqual([false, true]);
});

it("an open detail row lies over the blank columns and takes the click", async () => {
  const onClick = vi.fn();
  await mount({ extra: { getRowId: (row) => row.id, detail: detailRows, detailHeight: 80, defaultDetailExpanded: { mode: "collapsed", ids: ["r0"] }, renderDetail: () => <button type="button" style={{ marginInlineStart: 260 }} data-detail-button="" onClick={onClick}>Open</button> } });
  const button = await vi.waitFor(() => document.querySelector<HTMLElement>("[data-detail-button]") ?? expect.fail("no detail"));
  const box = button.getBoundingClientRect();
  expect(box.left).toBeGreaterThan(cellOf(0, 1)!.getBoundingClientRect().right);
  expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(button);
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
  await clickBlank(0, 0);
  await focused(0, 2);
});

it("a range drag at the end edge stops at the last column", async () => {
  await mount({ first: ["a", "b", "c", "d", "e", "f"].map((id) => col(id)) });
  const cell = cellOf(0, 0)!.getBoundingClientRect();
  const box = grid().getBoundingClientRect();
  const at = { bubbles: true, button: 0, pointerId: 1, clientY: cell.top + 5 };
  cellOf(0, 0)!.dispatchEvent(new PointerEvent("pointerdown", { ...at, clientX: cell.left + 5 }));
  document.dispatchEvent(new PointerEvent("pointermove", { ...at, clientX: box.right - 2 }));
  await rest(1200);
  document.dispatchEvent(new PointerEvent("pointerup", { ...at, clientX: box.right - 2 }));
  expect(blankCount(6)).toBe(10);
  expect(Math.abs(cellOf(0, 5)!.getBoundingClientRect().right - box.right)).toBeLessThan(40);
});

describe("a touch on a blank cell", () => {
  /** Dispatches one touch on blank column `offset` of row 0; `moved` pans before the release. */
  function touch(offset: number, moved = 0) {
    const box = layer().getBoundingClientRect();
    const point = { clientX: box.left + 150 * offset + 75, clientY: box.top + rowHeight() / 2 };
    const at = { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, ...point };
    document.elementFromPoint(point.clientX, point.clientY)!.dispatchEvent(new PointerEvent("pointerdown", at));
    if (moved > 0) document.dispatchEvent(new PointerEvent("pointermove", { ...at, clientY: point.clientY + moved }));
    document.dispatchEvent(new PointerEvent("pointerup", { ...at, clientY: point.clientY + moved }));
  }

  it("selects it with one tap and opens the editor with two", async () => {
    await mount();
    touch(0);
    await focused(0, 2);
    expect(cellOf(0, 2)?.querySelector("input")).toBeNull();
    touch(0);
    await vi.waitFor(() => expect(cellOf(0, 2)?.querySelector("input")).toBeTruthy());
  });

  it("does nothing when the finger scrolls", async () => {
    await mount();
    touch(0, 60);
    await rest(100);
    expect(cellOf(0, 2)).toBeNull();
  });
});

describe("a blank cell looks like a real one", () => {
  const spots: [string, number, number][] = [["blank column", 0, 2], ["blank row", 5, 1], ["blank corner", 5, 2]];
  const clickCell = (row: number, column: number) => {
    const box = grid().getBoundingClientRect();
    const x = column < 2 ? cellOf(0, column)!.getBoundingClientRect().left - box.left + 60 : cellOf(0, 1)!.getBoundingClientRect().right - box.left + 75;
    return userEvent.click(grid(), { position: { x, y: Math.round(cellOf(0, 0)!.getBoundingClientRect().top - box.top + (row + 0.5) * rowHeight()) } });
  };
  /** The frame around the selected cell. */
  const paint = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector)!;
    const { boxShadow } = getComputedStyle(element);
    const { height } = element.getBoundingClientRect();
    return { boxShadow, height: Math.round(height) };
  };
  const editorInset = () => {
    const input = document.activeElement as HTMLElement;
    const cell = input.closest('[role="gridcell"]')!.getBoundingClientRect();
    const box = input.getBoundingClientRect();
    return [input.tagName, Math.round(box.left - cell.left), Math.round(box.top - cell.top)];
  };

  it.each(spots)("%s: the ring stays while the editor is open, and the caret is inside it", async (_name, row, column) => {
    await mount();
    await clickCell(0, 0);
    await userEvent.keyboard("{F2}");
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    const real = { paint: paint("[data-grid-active-cell-overlay]"), inset: editorInset() };
    await userEvent.keyboard("{Escape}");
    await clickCell(row, column);
    await focused(row, column);
    const frameOf = () => (column < 2 ? "[data-grid-blank-active] > div > div" : "[data-grid-blank-active]");
    expect(paint(frameOf())).toEqual(real.paint);
    const top = cellOf(row, column)!.getBoundingClientRect().top;
    await userEvent.keyboard("{F2}");
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
    expect({ paint: paint(frameOf()), inset: editorInset() }).toEqual(real);
    expect(cellOf(row, column)!.getBoundingClientRect().top).toBe(top);
  });

  it("the row under the pointer is tinted across real and blank cells", async () => {
    await mount({ extra: { rowMarkers: "number" } });
    const hovered = () => [...document.querySelectorAll<HTMLElement>("[data-hovered]")].map((part) => part.dataset["gridBlankLine"] ?? part.dataset["gridRowIndex"]);
    await userEvent.hover(cellOf(1, 1)!);
    await vi.waitFor(() => expect(hovered()).toEqual(["1", "1"]));
    await userEvent.hover(layer(), { position: { x: 75, y: Math.round(1.5 * rowHeight()) } });
    await vi.waitFor(() => expect(hovered()).toEqual(["1", "1"]));
    await userEvent.hover(layer(), { position: { x: 75, y: Math.round(4.5 * rowHeight()) } });
    await vi.waitFor(() => expect(hovered()).toEqual(["4", "4", "4"]));
  });
});
