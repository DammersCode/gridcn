import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGrid } from "../data-grid";
import { detailRows } from "../detail-rows";
import { BROWSER_HEIGHT_CAP_PX } from "../virtualization/row-geometry";

type Row = { id: string };
const columns = [{ id: "id", header: "Id", accessorKey: "id" as const }];
const rows: Row[] = Array.from({ length: Math.ceil(BROWSER_HEIGHT_CAP_PX / 10_000) + 1 }, (_, i) => ({ id: `r${i}` }));
const capWarnings = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.filter(([message]) => String(message).includes("unreachable by scrolling"));

afterEach(() => vi.restoreAllMocks());

describe("the height limit warning of variable rows", () => {
  it.each([
    ["getRowHeight", { getRowHeight: () => 10_000 }],
    ["open detail rows", { detail: detailRows, detailHeight: 10_000, renderDetail: () => null, defaultDetailExpanded: { mode: "expanded" as const, ids: [] } }],
  ])("warns once with %s only when enableScrollScaling is false", (_name, props) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const scaled = render(<DataGrid data={rows} columns={columns} getRowId={(row) => row.id} {...props} />);
    expect(capWarnings(warn)).toHaveLength(0);
    scaled.unmount();
    const off = render(<DataGrid data={rows} columns={columns} getRowId={(row) => row.id} enableScrollScaling={false} {...props} />);
    off.rerender(<DataGrid data={[...rows]} columns={columns} getRowId={(row) => row.id} enableScrollScaling={false} {...props} />);
    expect(capWarnings(warn)).toHaveLength(1);
  });
});
