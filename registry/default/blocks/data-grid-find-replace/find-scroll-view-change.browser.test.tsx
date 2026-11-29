import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, useDataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import type { DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridSearch } from "@/registry/default/blocks/data-grid-toolbar/search";
import { useDataGridFindReplace } from "./use-data-grid-find-replace";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

type Row = { id: string; parent: string | null; name: string };

// 10 roots; r3 holds 40 children, and only its last child matches.
const treeRows: Row[] = Array.from({ length: 10 }, (_, i): Row[] => [
  { id: `r${i}`, parent: null, name: `root ${i}` },
  ...(i === 3 ? Array.from({ length: 40 }, (_, c) => ({ id: `r3-x${c}`, parent: "r3", name: c === 39 ? "Zebra" : `child ${c}` })) : []),
]).flat();
const flatRows: Row[] = Array.from({ length: 150 }, (_, i) => ({ id: `f${i}`, parent: null, name: i === 59 ? "Zebra" : `row ${i}` }));
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 200 }] as const);

type HarnessProps = { tree?: boolean; pageSize?: number; getRowHeight?: (row: Row, index: number) => number; openDetail?: string; onApi?: (api: DataGridApi<Row>) => void };

function ApiProbe({ onApi }: { onApi: (api: DataGridApi<Row>) => void }) {
  onApi(useDataGridApi<Row>());
  return null;
}

function Harness({ tree = false, pageSize, getRowHeight, openDetail, onApi }: HarnessProps) {
  const findReplace = useDataGridFindReplace();
  return (
    <div style={{ height: 420, width: 600 }}>
      <button type="button" onClick={() => findReplace.open()}>
        Open find
      </button>
      <DataGridProvider
        data={tree ? treeRows : flatRows}
        columns={columns}
        getRowId={(r) => r.id}
        tree={treeData} getParentId={tree ? (r) => r.parent : undefined}
        pageSize={pageSize}
        getRowHeight={getRowHeight}
        detail={detailRows} renderDetail={openDetail ? ({ rowId }) => <div>Detail of {rowId}</div> : undefined}
        detailHeight={100}
        defaultDetailExpanded={openDetail ? { mode: "collapsed", ids: [openDetail] } : undefined}
        plugins={[findReplace.plugin]}
      >
        <DataGridSearch />
        {onApi && <ApiProbe onApi={onApi} />}
        <DataGridRoot className="h-[420px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}

const scrollElement = () => document.querySelector<HTMLElement>('[role="grid"], [role="treegrid"]')!;
const activeCell = () => document.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]');
const activeText = () => activeCell()?.textContent ?? null;

function activeCellInView(): boolean {
  const cell = activeCell();
  if (!cell) return false;
  const body = scrollElement().getBoundingClientRect();
  const header = document.querySelector('[role="columnheader"]')!.getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  return rect.top >= header.bottom - 1 && rect.bottom <= body.bottom + 1;
}

async function findInPanel(text: string, status: string) {
  await page.getByRole("button", { name: "Open find" }).click();
  await page.getByRole("textbox", { name: "Find" }).fill(text);
  await expect.element(page.getByRole("dialog").getByRole("status")).toHaveTextContent(status);
}

async function findInToolbar(text: string, counter: string) {
  await page.getByRole("textbox", { name: "Search grid" }).fill(text);
  await expect.element(page.getByText(counter)).toBeInTheDocument();
}

describe("a search jump that changes the view scrolls by the new layout", () => {
  it("panel Next to a hit under a closed parent past the old view's height shows it, and a second Next keeps it shown", async () => {
    await render(<Harness tree />);
    await findInPanel("Zebra", "1 of 1 cell");
    await page.getByRole("dialog").getByRole("button", { name: "Next match" }).click();
    await expect.poll(activeText).toBe("Zebra");
    await expect.poll(activeCellInView).toBe(true);
    const top = scrollElement().scrollTop;
    await page.getByRole("dialog").getByRole("button", { name: "Next match" }).click();
    await expect.poll(activeCellInView).toBe(true);
    expect(scrollElement().scrollTop).toBe(top);
  });

  it("toolbar Enter to a hit under a closed parent past the old view's height shows it", async () => {
    await render(<Harness tree />);
    await findInToolbar("Zebra", "1/1");
    await userEvent.keyboard("{Enter}");
    await expect.poll(activeText).toBe("Zebra");
    await expect.poll(activeCellInView).toBe(true);
  });

  it("panel Next to a hit on another page with an open detail right above it shows it", async () => {
    await render(<Harness pageSize={20} openDetail="f58" />);
    await findInPanel("Zebra", "1 of 1 cell");
    await page.getByRole("dialog").getByRole("button", { name: "Next match" }).click();
    await expect.poll(activeText).toBe("Zebra");
    await expect.poll(activeCellInView).toBe(true);
  });

  it("toolbar Enter to a hit on another page with taller rows shows it", async () => {
    await render(<Harness pageSize={20} getRowHeight={(_, i) => (i < 25 ? 36 : 80)} />);
    await findInToolbar("Zebra", "1/1");
    await userEvent.keyboard("{Enter}");
    await expect.poll(activeText).toBe("Zebra");
    await expect.poll(activeCellInView).toBe(true);
  });

  it("api.scrollTo right after reveal in the same tick shows the revealed row", async () => {
    let api!: DataGridApi<Row>;
    await render(<Harness tree onApi={(next) => (api = next)} />);
    api.actions.reveal("r3-x39");
    api.actions.selectCell({ rowId: "r3-x39", columnId: "name" });
    api.scrollTo({ rowId: "r3-x39", columnId: "name" });
    await expect.poll(activeText).toBe("Zebra");
    await expect.poll(activeCellInView).toBe(true);
  });
});
