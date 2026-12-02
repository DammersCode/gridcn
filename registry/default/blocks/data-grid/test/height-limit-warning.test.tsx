import { cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DataGrid,
  DataGridBody,
  DataGridHeader,
  DataGridRoot,
  type ColumnDef,
} from "../data-grid";
import { useHeightLimitWarning } from "../root-dev-warnings";
import { uniformGeometry } from "../virtualization/row-geometry";

type Row = { id: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "Id", accessorKey: "id" },
];

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: String(i) }));
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => 360,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function heightWarnings(warn: { mock: { calls: unknown[][] } }): unknown[][] {
  return warn.mock.calls.filter((call) =>
    String(call[0]).includes("browser height limit"),
  );
}

function mount(rowCount: number, rowHeight?: number, enableScrollScaling = false) {
  return render(
    <DataGrid
      defaultData={makeRows(rowCount)}
      columns={columns}
      getRowId={(row) => row.id}
    >
      <DataGridRoot rowHeight={rowHeight} enableScrollScaling={enableScrollScaling}>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGrid>,
  );
}

describe("browser height limit warning", () => {
  it("warns once per instance when rows x rowHeight exceeds the limit with enableScrollScaling={false}", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const view = mount(900_000);
    view.rerender(
      <DataGrid
        defaultData={makeRows(900_000)}
        columns={columns}
        getRowId={(row) => row.id}
      >
        <DataGridRoot enableScrollScaling={false}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGrid>,
    );
    expect(heightWarnings(warn)).toHaveLength(1);
    expect(String(heightWarnings(warn)[0]?.[0])).toContain("900000 rows");
    expect(String(heightWarnings(warn)[0]?.[0])).toContain("Firefox shows no scroll range above about 490,000 rows at this row height. Chromium cannot reach the rows past about 930,000");
  });

  it("names a nonzero row count for a large row height", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mount(10_000, 2_000);
    expect(String(heightWarnings(warn)[0]?.[0])).toContain("above about 8,900 rows at this row height. Chromium cannot reach the rows past about 16,000");
  });

  it("stays silent with scroll scaling on, which keeps every row in reach", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mount(900_000, undefined, true);
    expect(heightWarnings(warn)).toHaveLength(0);
  });

  it("stays silent at 480,000 rows with the default row height", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mount(480_000);
    expect(heightWarnings(warn)).toHaveLength(0);
  });

  it("logs exactly one height warning for variable heights over the limit with enableScrollScaling={false}", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <DataGrid defaultData={makeRows(300_000)} columns={columns} getRowId={(row) => row.id} getRowHeight={() => 90}>
        <DataGridRoot enableScrollScaling={false}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGrid>,
    );
    expect(heightWarnings(warn)).toHaveLength(1);
    expect(String(heightWarnings(warn)[0]?.[0])).toContain("with getRowHeight");
  });

  it("warns once with scroll scaling on only when one scrollbar px spans more than one row", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const spans = (rowCount: number) => warn.mock.calls.filter(([message]) => String(message).includes(`${rowCount} rows need more than`));
    renderHook(() => useHeightLimitWarning(true, 15_000_000, 36, uniformGeometry(15_000_000, 36)));
    expect(spans(15_000_000)).toHaveLength(0);
    const view = renderHook(({ rowCount }) => useHeightLimitWarning(true, rowCount, 36, uniformGeometry(rowCount, 36)), { initialProps: { rowCount: 15_000_001 } });
    view.rerender({ rowCount: 15_000_002 });
    expect(spans(15_000_001)).toHaveLength(1);
    expect(spans(15_000_002)).toHaveLength(0);
  });

  it("stays silent in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mount(900_000);
    expect(heightWarnings(warn)).toHaveLength(0);
  });
});
