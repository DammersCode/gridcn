import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import DataGridPlaygroundDemo from "./data-grid-playground-demo";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply
import "@/app/global.css";

const LAZY_TOTAL_COUNT = 5_000;

/** Mirrors the demo's `lazyRowAt` name field, so expectations read as the server's own order. */
function nameAt(index: number): string {
  return `Person ${index}`;
}

function firstColumnTexts(count: number): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="row"] [role="gridcell"]:first-child'))
    .slice(0, count)
    .map((cell) => cell.textContent ?? "");
}

function serverSortText(): string {
  return document.querySelector<HTMLElement>('[data-testid="lazy-server-sort"]')?.textContent ?? "";
}

/** Re-queried per click: a sort change remounts the lazy subtree, so any held header node is stale. */
function clickNameHeader(): void {
  document.querySelector<HTMLElement>('[role="columnheader"][data-column-id="name"]')!.click();
}

/** Selects `option` in the Nth control-bar select (0 = Mode, 2 = Header click). Options portal out, so both are queried from the document. */
async function chooseInSelect(index: number, option: string): Promise<void> {
  const combos = Array.from(document.querySelectorAll<HTMLElement>('[role="combobox"]'));
  await userEvent.click(combos[index]!);
  const optionElement = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((o) => o.textContent === option);
  await vi.waitFor(() => expect(optionElement()).toBeDefined());
  await userEvent.click(optionElement()!);
  await vi.waitFor(() => expect(combos[index]).toHaveAttribute("aria-expanded", "false"));
}

/** The lazy fetch is latency-simulated (300ms), so the window and the sort label are awaited rather than assumed. */
const LAZY_TIMEOUT_MS = 10_000;
const expectLazyState = (sort: string, firstThree: string[]) =>
  vi.waitFor(
    () => {
      expect(serverSortText()).toBe(sort);
      expect(firstColumnTexts(3)).toEqual(firstThree);
    },
    { timeout: LAZY_TIMEOUT_MS },
  );

describe("playground: lazy + sort is server-side", () => {
  it("sorting in lazy mode reorders from the server, not by re-sorting the loaded window", async () => {
    await render(<DataGridPlaygroundDemo />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();

    await chooseInSelect(0, "lazy");
    await chooseInSelect(2, "sort");

    // unsorted: the server serves rows in index order, so the window starts at index 0.
    await expectLazyState("Server sort: none", [nameAt(0), nameAt(1), nameAt(2)]);

    clickNameHeader();
    await vi.waitFor(() => expect(serverSortText()).toBe("Server sort: name:asc"), { timeout: LAZY_TIMEOUT_MS });

    clickNameHeader();
    await vi.waitFor(() => expect(serverSortText()).toBe("Server sort: name:desc"), { timeout: LAZY_TIMEOUT_MS });

    // The decisive assertion: the server sorts all 5k rows by name descending (numeric-aware) and
    // serves the first window of THAT order. A client-side re-sort could only reorder the rows it
    // had already fetched — the low indices — and would show Person 79, 78, ... here instead.
    await vi.waitFor(
      () => expect(firstColumnTexts(3)).toEqual([nameAt(LAZY_TOTAL_COUNT - 1), nameAt(LAZY_TOTAL_COUNT - 2), nameAt(LAZY_TOTAL_COUNT - 3)]),
      { timeout: LAZY_TIMEOUT_MS },
    );

    // third click completes the asc -> desc -> none cycle and returns the server to index order.
    clickNameHeader();
    await expectLazyState("Server sort: none", [nameAt(0), nameAt(1), nameAt(2)]);
  });
});
