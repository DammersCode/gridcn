import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DataGridSearch } from "./search";

afterEach(cleanup);

type Row = { id: string; name: string };

const rows: Row[] = [
  { id: "r0", name: "Alice" },
  { id: "r1", name: "Bob" },
];

const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text", width: 100 }] as const);

describe("DataGridSearch width", () => {
  const mount = (className?: string) =>
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridSearch className={className} />
      </DataGridProvider>,
    ).container.querySelector<HTMLElement>("[data-grid-search]")!;

  it("is 18rem wide by default and takes the width of className", () => {
    expect(mount().className).toContain("w-72");
    cleanup();
    const root = mount("w-full");
    expect(root.className).toContain("w-full");
    expect(root.className).not.toContain("w-72");
    expect(root.firstElementChild!.className).not.toContain("w-72");
  });
});

function renderSearch() {
  return render(
    <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
      <DataGridSearch />
      <DataGridRoot>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
}

describe("DataGridSearch field", () => {
  it("takes at most 500 characters, the length the search keeps", () => {
    renderSearch();
    expect(screen.getByRole("textbox", { name: "Search grid" }).getAttribute("maxlength")).toBe("500");
  });
});

describe("DataGridSearch byWord", () => {
  it.each([
    [undefined, 2],
    [false, 1],
  ] as const)("byWord=%s finds %i cells for 'alice bob'", (byWord, count) => {
    const pairs: Row[] = [{ id: "r0", name: "Alice Bob" }, { id: "r1", name: "Bob Alice" }];
    let store: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      store = useDataGridStoreApi();
      return null;
    }
    render(
      <DataGridProvider data={pairs} columns={columns} getRowId={(r) => r.id} searchMode="highlight" inputDebounceMs={0}>
        <DataGridSearch byWord={byWord} />
        <Probe />
      </DataGridProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Search grid" }), { target: { value: "alice bob" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "Search grid" }));
    expect(store!.getState().searchMatches).toHaveLength(count);
  });

  it("byWord=false also searches a seeded text and a text restored through setSearchText as one phrase", () => {
    const pairs: Row[] = [{ id: "r0", name: "Alice Bob" }, { id: "r1", name: "Bob Alice" }];
    let store: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      store = useDataGridStoreApi();
      return null;
    }
    render(
      <DataGridProvider data={pairs} columns={columns} getRowId={(r) => r.id} searchMode="highlight" defaultSearchText="alice bob">
        <DataGridSearch byWord={false} />
        <Probe />
      </DataGridProvider>,
    );
    expect(store!.getState().searchMatches).toHaveLength(1);
    act(() => store!.getState().actions.setSearchText("bob alice"));
    expect(store!.getState().searchMatches.map((match) => match.rowId)).toEqual(["r1"]);
  });
});

describe("DataGridSearch debounce", () => {
  it("does not filter rows immediately on keystroke", () => {
    vi.useFakeTimers();
    renderSearch();
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alice" } });
    // before the 200ms debounce elapses, no match badge should exist yet
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("commits the search after the debounce window elapses", () => {
    vi.useFakeTimers();
    renderSearch();
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alice" } });
    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText("1/1")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("honours a custom debounceMs instead of the 200ms default", () => {
    vi.useFakeTimers();
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <DataGridSearch debounceMs={500} />
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alice" } });
    // the 200ms default has long passed, but the 500ms window has not — nothing committed yet.
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByText("1/1")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("restarts the debounce on each keystroke instead of firing per-keystroke", () => {
    vi.useFakeTimers();
    renderSearch();
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "a" } });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    fireEvent.change(input, { target: { value: "al" } });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    // 300ms of wall-clock elapsed since the first keystroke, but only 150ms since the latest —
    // a naive per-keystroke debounce would have already committed "a" by now.
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.getByText("1/1")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("Escape clears immediately, bypassing the debounce", () => {
    vi.useFakeTimers();
    renderSearch();
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alice" } });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByText("1/1")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  // a11y: the match-count badge is the only non-visual signal a screen-reader user gets for search
  // results — without aria-live, "1/1" -> "2/2" as more matches stream in is silent to them.
  it("exposes the match-count badge as an aria-live region (role=status)", () => {
    vi.useFakeTimers();
    renderSearch();
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alice" } });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    // text-scoped: the grid body carries its own (empty) row-reorder live region, and
    // role=status gets no accessible name from content, so match on textContent instead
    const status = screen.getAllByRole("status").find((el) => el.textContent === "1/1")!;
    expect(status).toHaveTextContent("1/1");
    expect(status).toHaveAttribute("aria-live", "polite");
    vi.useRealTimers();
  });
});

describe("DataGridSearch input rules", () => {
  function renderWith(providerProps: { inputDebounceMs?: number } = {}, searchProps: { debounceMs?: number } = {}) {
    const view = render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} {...providerProps}>
        <DataGridSearch {...searchProps} />
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    return { view, input: screen.getByRole<HTMLInputElement>("textbox", { name: "Search grid" }) };
  }

  it("the provider's inputDebounceMs sets the wait, and the component's debounceMs wins", () => {
    vi.useFakeTimers();
    const { input } = renderWith({ inputDebounceMs: 500 });
    fireEvent.change(input, { target: { value: "alice" } });
    act(() => void vi.advanceTimersByTime(499));
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByText("1/1")).toBeInTheDocument();
    cleanup();
    const second = renderWith({ inputDebounceMs: 500 }, { debounceMs: 50 });
    fireEvent.change(second.input, { target: { value: "alice" } });
    act(() => void vi.advanceTimersByTime(50));
    expect(screen.getByText("1/1")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("inputDebounceMs 0 commits each keystroke", () => {
    const { input } = renderWith({ inputDebounceMs: 0 });
    fireEvent.change(input, { target: { value: "bob" } });
    expect(screen.getByText("1/1")).toBeInTheDocument();
  });

  it("Enter with text pending commits it and jumps to the first match of the new text, then steps on", () => {
    vi.useFakeTimers();
    let store: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      store = useDataGridStoreApi();
      return null;
    }
    const manyRows: Row[] = [
      { id: "r0", name: "Beta" },
      { id: "r1", name: "Alpha one" },
      { id: "r2", name: "Alpha two" },
    ];
    render(
      <DataGridProvider data={manyRows} columns={columns} getRowId={(r) => r.id} searchMode="highlight">
        <DataGridSearch />
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
          <Probe />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alpha" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("1/2")).toBeInTheDocument();
    expect(store!.getState().activeCell).toEqual({ col: 0, row: 1 });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("2/2")).toBeInTheDocument();
    expect(store!.getState().activeCell).toEqual({ col: 0, row: 2 });
    vi.useRealTimers();
  });

  it("Enter walks every match when two rows share one row id", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let store: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      store = useDataGridStoreApi();
      return null;
    }
    const twins: Row[] = [
      { id: "a", name: "Alpha 1" },
      { id: "a", name: "Alpha 2" },
      { id: "b", name: "Alpha 3" },
      { id: "c", name: "Alpha 4" },
    ];
    render(
      <DataGridProvider data={twins} columns={columns} getRowId={(r) => r.id} searchMode="highlight">
        <DataGridSearch />
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
          <Probe />
        </DataGridRoot>
      </DataGridProvider>,
    );
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alpha" } });
    const steps = [];
    for (let i = 0; i < 4; i++) {
      fireEvent.keyDown(input, { key: "Enter" });
      steps.push({ badge: screen.getByText(/^\d+\/4$/).textContent, row: store!.getState().activeCell?.row });
    }
    expect(steps).toEqual([{ badge: "1/4", row: 0 }, { badge: "2/4", row: 1 }, { badge: "3/4", row: 2 }, { badge: "4/4", row: 3 }]);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("with controlled searchText, Enter after typing still jumps to the first match once the parent applies the text", () => {
    vi.useFakeTimers();
    let store: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      store = useDataGridStoreApi();
      return null;
    }
    const manyRows: Row[] = [
      { id: "r0", name: "Beta" },
      { id: "r1", name: "Alpha one" },
      { id: "r2", name: "Alpha two" },
    ];
    function Controlled() {
      const [text, setText] = useState("");
      return (
        <DataGridProvider data={manyRows} columns={columns} getRowId={(r) => r.id} searchMode="highlight" searchText={text} onSearchTextChange={setText}>
          <DataGridSearch />
          <DataGridRoot>
            <DataGridHeader />
            <DataGridBody />
            <Probe />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Controlled />);
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alpha" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store!.getState().activeCell).toEqual({ col: 0, row: 1 });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store!.getState().activeCell).toEqual({ col: 0, row: 2 });
    vi.useRealTimers();
  });

  it("a data change with the same query keeps the match position", () => {
    vi.useFakeTimers();
    const first: Row[] = [
      { id: "r0", name: "Alpha one" },
      { id: "r1", name: "Alpha two" },
      { id: "r2", name: "Alpha three" },
    ];
    function Live() {
      const [data, setData] = useState(first);
      return (
        <DataGridProvider data={data} columns={columns} getRowId={(r) => r.id}>
          <DataGridSearch />
          <button onClick={() => setData(first.map((row) => ({ ...row })))}>refetch</button>
          <button onClick={() => setData(first.slice(0, 2))}>shrink</button>
          <DataGridRoot>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Live />);
    const input = screen.getByRole("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alpha" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("3/3")).toBeInTheDocument();
    fireEvent.click(screen.getByText("refetch"));
    expect(screen.getByText("3/3")).toBeInTheDocument();
    fireEvent.click(screen.getByText("shrink"));
    expect(screen.getByText("2/2")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("1/2")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("blur commits the pending text", () => {
    vi.useFakeTimers();
    const { input } = renderWith();
    fireEvent.change(input, { target: { value: "alice" } });
    fireEvent.blur(input);
    expect(screen.getByText("1/1")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("Enter during an IME composition does nothing, and the composed text commits after compositionend", () => {
    vi.useFakeTimers();
    const { input } = renderWith();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "ali" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    fireEvent.compositionEnd(input);
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.getByText("1/1")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("unmounting inside the wait still commits the last keystrokes to the store", () => {
    vi.useFakeTimers();
    let api: { getState: () => { searchText: string } } | null = null;
    function Probe() {
      api = useDataGridStoreApi();
      return null;
    }
    const view = render(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <Probe />
        <DataGridSearch />
      </DataGridProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Search grid" }), { target: { value: "bo" } });
    const store = api!;
    view.rerender(
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id}>
        <Probe />
      </DataGridProvider>,
    );
    expect(store.getState().searchText).toBe("bo");
    vi.useRealTimers();
  });
});

describe("DataGridSearch with controlled searchText", () => {
  it("keeps the typed text after the commit while the parent applies it", () => {
    vi.useFakeTimers();
    function Controlled() {
      const [text, setText] = useState("");
      return (
        <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} searchText={text} onSearchTextChange={setText}>
          <DataGridSearch />
        </DataGridProvider>
      );
    }
    render(<Controlled />);
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Search grid" });
    fireEvent.change(input, { target: { value: "alice" } });
    act(() => void vi.advanceTimersByTime(200));
    expect(input.value).toBe("alice");
    vi.useRealTimers();
  });
});

describe("DataGridSearch after a stream write", () => {
  it("keeps the counter and Next on the active hit when a write drops an earlier hit", () => {
    vi.useFakeTimers();
    const people: Row[] = [{ id: "r0", name: "Alice" }, { id: "r1", name: "Alina" }, { id: "r2", name: "Alma" }];
    let api: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      api = useDataGridStoreApi();
      return null;
    }
    render(
      <DataGridProvider defaultData={people} columns={columns} getRowId={(r) => r.id}>
        <Probe />
        <DataGridSearch />
        <DataGridRoot>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Search grid" }), { target: { value: "al" } });
    act(() => void vi.advanceTimersByTime(200));
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("2/3")).toBeInTheDocument();
    act(() => void api!.getState().actions.updateCells([{ rowId: "r0", columnId: "name", value: "Bob" }], { source: "stream" }));
    expect(screen.getByText("1/2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect({ counter: screen.getByText("2/2").textContent, active: api!.getState().activeCell }).toEqual({ counter: "2/2", active: { col: 0, row: 2 } });
    vi.useRealTimers();
  });
});
