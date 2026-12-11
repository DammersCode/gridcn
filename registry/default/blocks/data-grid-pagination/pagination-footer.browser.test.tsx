import { page, userEvent } from "vitest/browser";
import { Component, useState, type ReactNode } from "react";
import { vi, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import axe from "axe-core";
import { DataGrid, DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridPagination } from "./use-data-grid-pagination";
import { useDataGridServerPager } from "./use-data-grid-server-pager";
import { DataGridPaginationBar, DataGridPaginationPrev, DataGridPaginationNext } from "./pagination-footer";
import { GRID_ATTR } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// real stylesheet so Select/Button layout is real, matching other block browser tests
import "@/app/global.css";

// Render errors surface async in a real browser render, not synchronously from render() — an
// error boundary is the reliable way to observe the thrown context-guard message.
class CaughtError extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? this.state.error.message : this.props.children;
  }
}

type Row = { id: string; name: string };

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `Person ${i}` }));
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
] as const);

function PaginatedGrid({ onPageChange }: { onPageChange?: () => void }) {
  const { pageData, pager } = useDataGridPagination({ data: makeRows(101), defaultPageSize: 25 });
  return (
    <div style={{ height: 360, width: 400 }}>
      <DataGrid data={pageData} columns={columns} getRowId={(r) => r.id} className="h-72" />
      <DataGridPaginationBar {...pager} onPageChange={(page: number) => { onPageChange?.(); pager.onPageChange(page); }} />
    </div>
  );
}

const slidingRows = makeRows(251);

function SlidingPaginatedGrid({ windowSize }: { windowSize?: number }) {
  const { pageData, pager } = useDataGridPagination({ data: slidingRows, defaultPageSize: 25 });
  return (
    <div style={{ height: 360, width: 400 }}>
      <DataGrid data={pageData} columns={columns} getRowId={(r) => r.id} className="h-72" />
      <DataGridPaginationBar {...pager} windowSize={windowSize} />
    </div>
  );
}

function CustomPaginatedGrid() {
  const { pageData, pager } = useDataGridPagination({ data: makeRows(101), defaultPageSize: 25 });
  return (
    <div style={{ height: 360, width: 400 }}>
      <DataGrid data={pageData} columns={columns} getRowId={(r) => r.id} className="h-72" />
      <DataGridPaginationBar {...pager}>
        <DataGridPaginationPrev />
        <DataGridPaginationNext />
      </DataGridPaginationBar>
    </div>
  );
}

describe("DataGridPaginationBar: default layout", () => {
  it("shows the range label for the first page and the first row's content", async () => {
    await render(<PaginatedGrid />);
    await expect.element(page.getByText("1–25 of 101")).toBeInTheDocument();
    await expect.element(page.getByText("Person 0")).toBeInTheDocument();
  });

  it("stamps GRID_ATTR.pagination on the footer root, for CSS-only targeting", async () => {
    await render(<PaginatedGrid />);
    const footer = document.querySelector(`[${GRID_ATTR.pagination}]`);
    expect(footer).not.toBeNull();
  });

  it("next page updates the rendered rows and the range label", async () => {
    await render(<PaginatedGrid />);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect.element(page.getByText("26–50 of 101")).toBeInTheDocument();
    await expect.element(page.getByText("Person 25")).toBeInTheDocument();
    await expect.element(page.getByText("Person 0")).not.toBeInTheDocument();
  });

  it("a numbered page button jumps directly to that page", async () => {
    await render(<PaginatedGrid />);
    await page.getByRole("button", { name: "Go to page 3" }).click();
    await expect.element(page.getByText("51–75 of 101")).toBeInTheDocument();
    await expect.element(page.getByText("Person 50")).toBeInTheDocument();
  });

  it("previous page is disabled on page 1 and next page is disabled on the last page", async () => {
    await render(<PaginatedGrid />);
    await expect.element(page.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await page.getByRole("button", { name: "Go to page 5" }).click();
    await expect.element(page.getByText("101–101 of 101")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("the page-size trigger shows the label without opening, not the raw value", async () => {
    await render(<PaginatedGrid />);
    await expect.element(page.getByRole("combobox", { name: "Rows per page" })).toHaveTextContent("25 / page");
  });

  it("the open page-size list sits inside a region for axe", async () => {
    await render(
      <main>
        <PaginatedGrid />
      </main>,
    );
    await page.getByRole("combobox", { name: "Rows per page" }).click();
    await expect.element(page.getByRole("option", { name: "50 / page" })).toBeVisible();
    const results = await axe.run(document.body, { runOnly: ["region"] });
    expect(results.violations.map((v) => `${v.id}:${v.nodes.length}`)).toEqual([]);
  });

  it("changing the page-size select re-slices the grid and resets the visible range", async () => {
    await render(<PaginatedGrid />);
    await page.getByRole("combobox", { name: "Rows per page" }).click();
    await page.getByRole("option", { name: "50 / page" }).click();
    await expect.element(page.getByText("1–50 of 101")).toBeInTheDocument();
    await expect.element(page.getByText("Person 0")).toBeInTheDocument();
  });
});

describe("DataGridPaginationBar: first/last", () => {
  it("jumps to the last page and disables itself there, then jumps back to the first page", async () => {
    await render(<PaginatedGrid />);
    await expect.element(page.getByRole("button", { name: "First page" })).toBeDisabled();

    await page.getByRole("button", { name: "Last page" }).click();
    await expect.element(page.getByText("101–101 of 101")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Last page" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Next page" })).toBeDisabled();

    await page.getByRole("button", { name: "First page" }).click();
    await expect.element(page.getByText("1–25 of 101")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "First page" })).toBeDisabled();
  });
});

describe("DataGridPaginationBar: keyboard focus at the edges", () => {
  it("keeps the focus on Next when Enter reaches the last page, and marks it aria-disabled", async () => {
    const turn = vi.fn();
    await render(<PaginatedGrid onPageChange={turn} />);
    const next = page.getByRole("button", { name: "Next page" });
    next.element().focus();
    for (let i = 0; i < 5; i++) await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("101–101 of 101")).toBeInTheDocument();
    expect(document.activeElement).toBe(next.element());
    expect(turn).toHaveBeenCalledTimes(4); // the fifth Enter is blocked
    await expect.element(next).toHaveAttribute("aria-disabled", "true");
    expect(next.element().hasAttribute("disabled")).toBe(false);
  });
});

describe("DataGridPaginationBar: windowSize", () => {
  it("the default layout's page buttons follow the bar's windowSize", async () => {
    const screen = await render(<SlidingPaginatedGrid />);
    // 251 rows / 25 per page = 11 pages; default window of 5 on page 1 shows pages 1-5
    await expect.element(page.getByRole("button", { name: "Go to page 5" })).toBeInTheDocument();
    expect(page.getByRole("button", { name: "Go to page 6" }).elements()).toHaveLength(0);

    await screen.rerender(<SlidingPaginatedGrid windowSize={3} />);
    await expect.element(page.getByRole("button", { name: "Go to page 3" })).toBeInTheDocument();
    expect(page.getByRole("button", { name: "Go to page 4" }).elements()).toHaveLength(0);
  });
});

describe("DataGridPaginationBar: custom composition", () => {
  it("renders only the composed parts and still pages", async () => {
    await render(<CustomPaginatedGrid />);
    await expect.element(page.getByRole("button", { name: "Previous page" })).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Next page" })).toBeInTheDocument();
    expect(page.getByRole("button", { name: "First page" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Go to page 1" }).elements()).toHaveLength(0);
    expect(page.getByText("1–25 of 101").elements()).toHaveLength(0);

    await page.getByRole("button", { name: "Next page" }).click();
    await expect.element(page.getByText("Person 25")).toBeInTheDocument();
  });
});

describe("DataGridPaginationBar: context guard", () => {
  it("throws when a part is rendered outside the bar", async () => {
    await render(
      <CaughtError>
        <DataGridPaginationPrev />
      </CaughtError>,
    );
    await expect.element(page.getByText(/must be used inside a <DataGridPaginationBar>/)).toBeInTheDocument();
  });
});

describe("pagination icons in a right-to-left page", () => {
  it("mirrors the chevrons so previous points to the inline start", async () => {
    document.documentElement.dir = "rtl";
    try {
      await render(<PaginatedGrid />);
      await expect.element(page.getByRole("button", { name: /previous page/i })).toBeInTheDocument();
      for (const icon of document.querySelectorAll<SVGElement>("button svg.lucide-chevron-left, button svg.lucide-chevrons-left, button svg.lucide-chevron-right, button svg.lucide-chevrons-right")) {
        expect(getComputedStyle(icon).rotate).toBe("180deg");
      }
      expect(document.querySelectorAll("button svg.lucide-chevron-left").length).toBe(1);
    } finally {
      document.documentElement.dir = "";
    }
  });
});

function OpenEndedGrid({ initialPage, hasNextPage }: { initialPage: number; hasNextPage: boolean }) {
  const [current, setCurrent] = useState(initialPage);
  const { pager } = useDataGridServerPager({ page: current, pageSize: 25, totalRowCount: null, hasMore: hasNextPage, onPageChange: setCurrent });
  return (
    <div style={{ height: 360, width: 400 }}>
      <DataGrid data={makeRows(25)} columns={columns} getRowId={(r) => r.id} className="h-72" />
      <DataGridPaginationBar {...pager} />
    </div>
  );
}

describe("DataGridPaginationBar: unknown total", () => {
  it("shows the page label instead of a range and disables Last", async () => {
    await render(<OpenEndedGrid initialPage={3} hasNextPage />);
    await expect.element(page.getByText("Page 3")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Last page" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Next page" })).toBeEnabled();
  });

  it("disables Next without a next page and keeps Previous", async () => {
    await render(<OpenEndedGrid initialPage={3} hasNextPage={false} />);
    await expect.element(page.getByRole("button", { name: "Next page" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Previous page" })).toBeEnabled();
  });

  it("Next advances the page label", async () => {
    await render(<OpenEndedGrid initialPage={1} hasNextPage />);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect.element(page.getByText("Page 2")).toBeInTheDocument();
  });
});

function ProviderPagedGrid() {
  return (
    <div style={{ height: 360, width: 400 }}>
      <DataGridProvider data={makeRows(101)} columns={columns} getRowId={(r) => r.id} defaultPageSize={25} headerClickBehavior="sort">
        <DataGridRoot className="h-72">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
        <DataGridPaginationBar />
      </DataGridProvider>
    </div>
  );
}

describe("DataGridPaginationBar: inside a provider that pages its view", () => {
  it("reads the pager from the grid, pages the rows, and marks the sorted header", async () => {
    await render(<ProviderPagedGrid />);
    await expect.element(page.getByText("1–25 of 101")).toBeInTheDocument();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect.element(page.getByText("26–50 of 101")).toBeInTheDocument();
    await expect.element(page.getByText("Person 25")).toBeInTheDocument();
    await page.getByRole("columnheader", { name: "Name" }).click();
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
  });
});
