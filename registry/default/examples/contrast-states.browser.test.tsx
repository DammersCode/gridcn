import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import type { ReactNode } from "react";
import axe from "axe-core";
import "@/app/global.css";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { gridAttrSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DataGridImportButton } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { useDataGridComments } from "@/registry/default/blocks/data-grid-comments/data-grid-comments";
import FindDemo from "./data-grid-find-replace-demo";
import ViewsDemo from "./data-grid-views-demo";

vi.mock("nuqs/adapters/next/app", async () => {
  const { NuqsTestingAdapter } = await import("nuqs/adapters/testing");
  const { createElement } = await import("react");
  return { NuqsAdapter: ({ children }: { children: ReactNode }) => createElement(NuqsTestingAdapter, { searchParams: "", children }) };
});

type Row = { id: string; name: string; age: number };
const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
] as const);
const rows: Row[] = [
  { id: "a", name: "Ann", age: 3 },
  { id: "b", name: "Bo", age: 4 },
];
const alice = { id: "alice", name: "Alice" };

function Grid({ children, plugins }: { children?: ReactNode; plugins?: never[] }) {
  return (
    <main>
      <DataGridProvider defaultData={rows} columns={columns} getRowId={(r) => r.id} plugins={plugins}>
        {children}
        <DataGridRoot aria-label="People" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </main>
  );
}

function CommentsGrid() {
  const comments = useDataGridComments({
    currentUser: alice,
    defaultComments: [{ id: "c1", rowId: "a", columnId: "name", text: "Mine", author: alice, createdAt: Date.UTC(2026, 0, 5), updatedAt: 1, version: 1, writeId: "w0", resolved: false }],
  });
  return <Grid plugins={[comments.plugin as never]} />;
}

const cellReady = () => expect.poll(() => document.querySelector('[role="gridcell"]'), { timeout: 6000 }).not.toBeNull();

async function contrastFailures(): Promise<string[]> {
  // A popup mid fade-in fails the rule; only time-based animations finish.
  await Promise.allSettled(document.getAnimations().filter((animation) => animation.timeline === document.timeline).map((animation) => animation.finished));
  const { violations } = await axe.run(document.body, { runOnly: ["color-contrast"] });
  return violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message ?? ""}`));
}

afterEach(() => document.documentElement.classList.remove("dark"));

describe.each(["light", "dark"] as const)("color contrast of open states, %s theme", (theme) => {
  const setTheme = () => document.documentElement.classList.toggle("dark", theme === "dark");

  it("the find panel with a replacement and no match", async () => {
    setTheme();
    await render(<main><FindDemo /></main>);
    await cellReady();
    await userEvent.click(page.getByRole("button", { name: "Find and replace" }));
    await userEvent.type(page.getByRole("textbox", { name: "Replace with" }), "Typed");
    expect(await contrastFailures()).toEqual([]);
  });

  it("the views popover with an empty view name", async () => {
    setTheme();
    await render(<main><ViewsDemo /></main>);
    await cellReady();
    await userEvent.click(page.getByRole("button", { name: /^Views/ }).first());
    await expect.element(page.getByRole("textbox", { name: "View name" })).toBeInTheDocument();
    expect(await contrastFailures()).toEqual([]);
  });

  it("the import preview with an invalid value", async () => {
    setTheme();
    await render(
      <Grid>
        <DataGridImportButton createRow={(i): Row => ({ id: `n${i}`, name: "", age: 0 })} />
      </Grid>,
    );
    await cellReady();
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await userEvent.upload(page.elementLocator(document.querySelector('input[type="file"]')!), new File(["Name,Age\nAnn,x\nBo,3"], "p.csv", { type: "text/csv" }));
    await expect.element(page.getByText("1 invalid")).toBeInTheDocument();
    expect(await contrastFailures()).toEqual([]);
  });

  it("the comment delete confirmation", async () => {
    setTheme();
    await render(<CommentsGrid />);
    await expect.poll(() => document.querySelector(gridAttrSelector("commentMarker"))).not.toBeNull();
    document.querySelector<HTMLElement>(gridAttrSelector("commentMarker"))!.click();
    await page.getByRole("button", { name: /^Delete comment by Alice/ }).click();
    await expect.element(page.getByRole("button", { name: /^Confirm delete/ })).toBeInTheDocument();
    expect(await contrastFailures()).toEqual([]);
  });
});
