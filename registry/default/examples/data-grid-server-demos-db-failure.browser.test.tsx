import type { ReactNode } from "react";
import { page } from "vitest/browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import DataGridServerGroupingDemo from "./data-grid-server-grouping-demo";
import DataGridServerPivotDemo from "./data-grid-server-pivot-demo";
import DataGridServerQueryDemo from "./data-grid-server-query-demo";
import "@/app/global.css";

const db = vi.hoisted(() => ({ createQueryDemo: vi.fn() }));
vi.mock("./data-grid-server-query-demo-db", () => db);

const DEMOS: readonly [string, () => ReactNode][] = [
  ["server-query", DataGridServerQueryDemo],
  ["server-grouping", DataGridServerGroupingDemo],
  ["server-pivot", DataGridServerPivotDemo],
];

describe.each(DEMOS)("data-grid-%s-demo database", (_name, Demo) => {
  beforeEach(() => {
    db.createQueryDemo.mockReset();
  });

  it("says why the database did not start", async () => {
    db.createQueryDemo.mockRejectedValue(new Error("no WebAssembly"));
    await render(<Demo />);
    await expect.element(page.getByRole("alert")).toHaveTextContent("The in-browser database did not start: no WebAssembly");
  });

  it("closes a database that opens after the demo is gone", async () => {
    const close = vi.fn(() => Promise.resolve());
    let open: (demo: unknown) => void = () => {};
    db.createQueryDemo.mockReturnValue(new Promise((resolve) => (open = resolve)));
    const screen = await render(<Demo />);
    await vi.waitFor(() => expect(db.createQueryDemo).toHaveBeenCalled());
    await screen.unmount();
    open({ close });
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });
});
