import { page, userEvent } from "vitest/browser";
import { describe, expect, it, vi, type MockInstance } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { DataGridPrintButton } from "./data-grid-io";
// real stylesheet so Tailwind's `grid`/`overflow-auto` actually apply
import "@/app/global.css";

type Row = { id: string; name: string; note: string };

function makeRows(): Row[] {
  return [
    { id: "r0", name: "Alice", note: "hello, world" },
    { id: "r1", name: "Bob", note: "plain" },
  ];
}

const columns = defineColumns<Row>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "note", header: "Note", accessorKey: "note", type: "text", width: 200 },
] as const);

function renderGrid() {
  return render(
    <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
      <DataGridPrintButton />
      <DataGridRoot className="h-[200px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

// The iframe's window only exists after insertion, so the spy hooks the append entry points and
// patches `print` on each appended iframe's contentWindow (same helper as print-grid.test.ts).
function stubIframePrint(): { spy: ReturnType<typeof vi.fn>; restore: () => void } {
  const spy = vi.fn();
  const patched = new WeakSet<object>();
  const spies: MockInstance[] = [];
  for (const proto of [Element.prototype, Document.prototype]) {
    const target = proto as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const method of ["append", "appendChild"] as const) {
      const original = target[method];
      if (typeof original !== "function") continue;
      spies.push(
        vi.spyOn(target, method).mockImplementation(function (this: unknown, ...nodes: unknown[]) {
          const result = original.call(this, ...nodes);
          for (const node of nodes) {
            if (node instanceof HTMLIFrameElement) {
              const win = node.contentWindow;
              if (win && !patched.has(win)) {
                patched.add(win);
                win.print = () => spy();
              }
            }
          }
          return result;
        }),
      );
    }
  }
  return { spy, restore: () => spies.forEach((s) => s.mockRestore()) };
}

describe("DataGridPrintButton (browser)", () => {
  it("opens the print dialog with the grid's rows as a paged table", async () => {
    const { spy, restore } = stubIframePrint();
    try {
      await renderGrid();
      await expect.element(page.getByRole("button", { name: "Print" })).toBeInTheDocument();
      await userEvent.click(page.getByRole("button", { name: "Print" }));

      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      const iframe = document.querySelector("iframe");
      expect(iframe).not.toBeNull();
      expect(iframe!.getAttribute("sandbox")).toBe("allow-same-origin allow-modals");
      expect(iframe!.getAttribute("sandbox")!.split(" ")).not.toContain("allow-scripts");

      const doc = iframe!.contentDocument!;
      const table = doc.querySelector("table")!;
      expect([...table.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Name", "Note"]);
      expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
      expect([...table.querySelectorAll("tbody td")].map((td) => td.textContent)).toEqual(["Alice", "hello, world", "Bob", "plain"]);
      expect(doc.querySelector('meta[http-equiv="Content-Security-Policy"]')).not.toBeNull();
    } finally {
      restore();
    }
  });

  it("writes the cut-off note with the button's own labels", async () => {
    const { spy, restore } = stubIframePrint();
    try {
      await render(
        <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
          <DataGridPrintButton options={{ maxRows: 1 }} labels={{ printTruncated: (shown, total) => `Nur ${shown} von ${total}` }} />
          <DataGridRoot className="h-[200px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: "Print" }));
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect(document.querySelector("iframe")!.contentDocument!.body.textContent).toContain("Nur 1 von 2");
    } finally {
      restore();
    }
  });

  it("prints the rows an API-fed grid holds, as text, and not the rest of the server result", async () => {
    const { spy, restore } = stubIframePrint();
    const hostile = "<img src=x onerror=alert(1)>";
    const fetchRows = vi.fn(({ start, end }: { start: number; end: number }) =>
      Promise.resolve({
        rows: Array.from({ length: end - start }, (_, i): Row => ({ id: `r${start + i}`, name: start + i === 0 ? hostile : `Person ${start + i}`, note: "n" })),
        totalRowCount: 50,
      }),
    );
    function ApiGrid() {
      const server = useDataGridServerRows<Row>({ getRowId: (row) => row.id, fetchRows, defaultPageSize: 5 });
      return (
        <DataGridProvider {...server.providerProps} columns={columns}>
          <DataGridPrintButton />
          <DataGridRoot className="h-[200px]" {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    try {
      await render(<ApiGrid />);
      await expect.element(page.getByText("Person 4")).toBeInTheDocument();
      await userEvent.click(page.getByRole("button", { name: "Print" }));

      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      const doc = document.querySelector("iframe")!.contentDocument!;
      const cells = [...doc.querySelectorAll("tbody td")].map((td) => td.textContent);
      expect(doc.querySelectorAll("tbody tr")).toHaveLength(5);
      expect(cells[0]).toBe(hostile);
      expect(doc.querySelector("tbody img")).toBeNull();
      expect(cells).not.toContain("Person 5");
    } finally {
      restore();
    }
  });

  it("hands a failed print to onError as a print-failed event, and a retry from onError prints again", async () => {
    const { restore } = stubIframePrint();
    try {
      const failure = new Error("source failed");
      const source = vi.fn(() => Promise.reject(failure));
      const onError = vi.fn((event: GridErrorEvent) => {
        if (onError.mock.calls.length === 1) event.retry?.();
      });
      await render(
        <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
          <DataGridPrintButton options={{ source }} onError={onError} />
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: "Print" }));
      await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
      expect(source).toHaveBeenCalledTimes(2);
      expect(onError.mock.calls[0]![0]).toMatchObject({ code: "print-failed", message: "Print failed", error: failure });
    } finally {
      restore();
    }
  });

  it("is busy while a source loads, and a second click replaces the run", async () => {
    const { spy, restore } = stubIframePrint();
    try {
      const signals: AbortSignal[] = [];
      let release: (rows: Row[]) => void = () => {};
      const source = ({ signal }: { signal: AbortSignal }) => {
        signals.push(signal);
        return new Promise<Row[]>((resolve) => (release = resolve));
      };
      await render(
        <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
          <DataGridPrintButton options={{ source }} />
          <DataGridRoot className="h-[200px]">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>,
      );
      const button = page.getByRole("button", { name: "Print" });
      await userEvent.click(button);
      await expect.element(button).toHaveAttribute("aria-busy", "true");
      await userEvent.click(button);
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      expect(signals[0]!.aborted).toBe(true);
      release([{ id: "x", name: "From source", note: "n" }]);
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      await expect.element(button).not.toHaveAttribute("aria-busy");
    } finally {
      restore();
      document.querySelectorAll("iframe").forEach((frame) => frame.remove());
    }
  });

  it("aborts a loading source when the button unmounts", async () => {
    const { spy, restore } = stubIframePrint();
    try {
      let seen: AbortSignal | undefined;
      const source = ({ signal }: { signal: AbortSignal }) => {
        seen = signal;
        return new Promise<Row[]>(() => {});
      };
      const screen = await render(
        <DataGridProvider data={makeRows()} columns={columns} getRowId={(r) => r.id}>
          <DataGridPrintButton options={{ source }} />
        </DataGridProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: "Print" }));
      await vi.waitFor(() => expect(seen).toBeDefined());
      await screen.unmount();
      expect(seen!.aborted).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});
